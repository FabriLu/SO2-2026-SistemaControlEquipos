package uwf

import (
	"bytes"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Status representa el estado estructurado del Unified Write Filter (UWF)
type Status struct {
	Available        bool     `json:"available"`
	FilterEnabled    bool     `json:"filter_enabled"`     // Estado sesión actual
	NextSessionState bool     `json:"next_session_state"` // Estado próxima sesión tras reiniciar
	OverlayType      string   `json:"overlay_type"`       // RAM o DISK
	OverlayUsedMB    uint64   `json:"overlay_used_mb"`    // Megabytes usados del overlay
	OverlayMaxMB     uint64   `json:"overlay_max_mb"`     // Tamaño máximo configurado
	VolumeProtected  bool     `json:"volume_protected"`  // Indica si el volumen (ej. C:) está protegido
	ProtectedVolume  string   `json:"protected_volume"`   // Letra de unidad (ej. "C:")
	FileExclusions   []string `json:"file_exclusions"`    // Rutas excluidas
	NeedsRestart     bool     `json:"needs_restart"`      // True si Current != Next
	LastCheck        string   `json:"last_check"`
	IsSimulated      bool     `json:"is_simulated"`
}

// Manager administra la interacción con la utilidad del sistema uwfmgr.exe
type Manager struct {
	mu              sync.Mutex
	exePath         string
	protectedVolume string
	simulate        bool
	simStatus       Status
}

// NewManager crea una instancia del gestor de UWF
func NewManager(protectedVolume string, forceSimulation bool) *Manager {
	if protectedVolume == "" {
		protectedVolume = "C:"
	}

	exePath := findUwfmgrPath()
	available := (exePath != "")

	m := &Manager{
		exePath:         exePath,
		protectedVolume: strings.ToUpper(strings.TrimSuffix(protectedVolume, ":")) + ":",
		simulate:        forceSimulation || !available,
	}

	if m.simulate {
		log.Printf("[UWF] Modo de simulación activo (uwfmgr disponible: %v)", available)
		m.simStatus = Status{
			Available:        true,
			FilterEnabled:    true,
			NextSessionState: true,
			OverlayType:      "RAM",
			OverlayUsedMB:    48,
			OverlayMaxMB:     2048,
			VolumeProtected:  true,
			ProtectedVolume:  m.protectedVolume,
			FileExclusions: []string{
				`C:\Program Files\DeviceAgent`,
				`C:\ProgramData\DeviceAgent`,
			},
			NeedsRestart: false,
			LastCheck:    time.Now().UTC().Format(time.RFC3339),
			IsSimulated:  true,
		}
	} else {
		log.Printf("[UWF] uwfmgr.exe localizado en: %s", exePath)
	}

	return m
}

// findUwfmgrPath localiza el binario uwfmgr.exe en System32 o PATH
func findUwfmgrPath() string {
	candidates := []string{
		filepath.Join(os.Getenv("SystemRoot"), "System32", "uwfmgr.exe"),
		filepath.Join(os.Getenv("WINDIR"), "System32", "uwfmgr.exe"),
		`C:\Windows\System32\uwfmgr.exe`,
	}

	for _, c := range candidates {
		if c == "" {
			continue
		}
		if _, err := os.Stat(c); err == nil {
			return c
		}
	}

	path, err := exec.LookPath("uwfmgr.exe")
	if err == nil {
		return path
	}

	return ""
}

// executeCommand ejecuta de forma segura uwfmgr.exe con los argumentos dados
func (m *Manager) executeCommand(args ...string) (string, error) {
	if m.simulate {
		return m.handleSimulatedCommand(args...)
	}

	cmd := exec.Command(m.exePath, args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	err := cmd.Run()
	output := stdout.String()
	if stderr.Len() > 0 {
		output += "\n" + stderr.String()
	}

	if err != nil {
		return output, fmt.Errorf("error ejecutando uwfmgr %v: %w (salida: %s)", args, err, strings.TrimSpace(output))
	}

	return strings.TrimSpace(output), nil
}

// GetStatus obtiene y analiza el estado actual del filtro y overlay
func (m *Manager) GetStatus() (*Status, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if m.simulate {
		// Simular ligero incremento del overlay en el tiempo para visualización realista
		m.simStatus.OverlayUsedMB = 45 + uint64((time.Now().Unix()%120)/2)
		m.simStatus.LastCheck = time.Now().UTC().Format(time.RFC3339)
		statusCopy := m.simStatus
		return &statusCopy, nil
	}

	output, err := m.executeCommand("get-config")
	if err != nil {
		return &Status{
			Available:       true,
			ProtectedVolume: m.protectedVolume,
			LastCheck:       time.Now().UTC().Format(time.RFC3339),
		}, err
	}

	parsed := parseUwfConfig(output, m.protectedVolume)
	parsed.Available = true
	parsed.ProtectedVolume = m.protectedVolume
	parsed.LastCheck = time.Now().UTC().Format(time.RFC3339)
	parsed.NeedsRestart = (parsed.FilterEnabled != parsed.NextSessionState)

	return parsed, nil
}

// EnableFilter activa el filtro UWF (Congelado) para la siguiente sesión
func (m *Manager) EnableFilter() (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if m.simulate {
		m.simStatus.NextSessionState = true
		m.simStatus.NeedsRestart = (m.simStatus.FilterEnabled != m.simStatus.NextSessionState)
		return "Simulación: Filtro UWF programado para ACTIVARSE (requiere reinicio).", nil
	}

	// 1. Activar filtro
	outFilter, err := m.executeCommand("filter", "enable")
	if err != nil {
		return outFilter, err
	}

	// 2. Proteger volumen principal si no está protegido
	outVol, _ := m.executeCommand("volume", "protect", m.protectedVolume)

	return fmt.Sprintf("%s\n%s", outFilter, outVol), nil
}

// DisableFilter desactiva el filtro UWF (Modo Mantenimiento / Descongelado)
func (m *Manager) DisableFilter() (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if m.simulate {
		m.simStatus.NextSessionState = false
		m.simStatus.NeedsRestart = (m.simStatus.FilterEnabled != m.simStatus.NextSessionState)
		return "Simulación: Filtro UWF programado para DESACTIVARSE (requiere reinicio).", nil
	}

	return m.executeCommand("filter", "disable")
}

// AddFileExclusion agrega una exclusión de archivo o directorio a UWF
func (m *Manager) AddFileExclusion(path string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	cleanPath := filepath.Clean(path)

	if m.simulate {
		for _, e := range m.simStatus.FileExclusions {
			if strings.EqualFold(e, cleanPath) {
				return fmt.Sprintf("Exclusión ya existente: %s", cleanPath), nil
			}
		}
		m.simStatus.FileExclusions = append(m.simStatus.FileExclusions, cleanPath)
		return fmt.Sprintf("Simulación: Exclusión añadida: %s", cleanPath), nil
	}

	return m.executeCommand("file", "add-exclusion", cleanPath)
}

// RemoveFileExclusion elimina una exclusión
func (m *Manager) RemoveFileExclusion(path string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	cleanPath := filepath.Clean(path)
	if m.simulate {
		var updated []string
		for _, e := range m.simStatus.FileExclusions {
			if !strings.EqualFold(e, cleanPath) {
				updated = append(updated, e)
			}
		}
		m.simStatus.FileExclusions = updated
		return fmt.Sprintf("Simulación: Exclusión removida: %s", cleanPath), nil
	}

	return m.executeCommand("file", "remove-exclusion", cleanPath)
}

// ApplyDefaultExclusions aplica las rutas estándar del agente
func (m *Manager) ApplyDefaultExclusions(paths []string) []string {
	var results []string
	for _, p := range paths {
		out, err := m.AddFileExclusion(p)
		if err != nil {
			results = append(results, fmt.Sprintf("ERROR (%s): %v", p, err))
		} else {
			results = append(results, fmt.Sprintf("OK (%s): %s", p, strings.TrimSpace(out)))
		}
	}
	return results
}

// handleSimulatedCommand maneja comandos en modo simulación
func (m *Manager) handleSimulatedCommand(args ...string) (string, error) {
	if len(args) == 0 {
		return "uwfmgr simulado listo", nil
	}

	action := strings.ToLower(args[0])
	switch action {
	case "filter":
		if len(args) > 1 {
			sub := strings.ToLower(args[1])
			if sub == "enable" {
				m.simStatus.NextSessionState = true
				m.simStatus.NeedsRestart = (m.simStatus.FilterEnabled != m.simStatus.NextSessionState)
				return "UWF filter will be enabled on next reboot.", nil
			} else if sub == "disable" {
				m.simStatus.NextSessionState = false
				m.simStatus.NeedsRestart = (m.simStatus.FilterEnabled != m.simStatus.NextSessionState)
				return "UWF filter will be disabled on next reboot.", nil
			}
		}
	case "volume":
		return fmt.Sprintf("Volume %s protection configured.", m.protectedVolume), nil
	case "file":
		if len(args) > 2 && strings.ToLower(args[1]) == "add-exclusion" {
			path := args[2]
			m.simStatus.FileExclusions = append(m.simStatus.FileExclusions, path)
			return fmt.Sprintf("Added exclusion for %s", path), nil
		}
	}
	return "Comando simulado procesado correctamente.", nil
}

// parseUwfConfig analiza la salida textual de uwfmgr get-config (admite EN y ES)
func parseUwfConfig(raw string, targetVolume string) *Status {
	s := &Status{
		OverlayType:     "RAM",
		OverlayMaxMB:    2048,
		ProtectedVolume: targetVolume,
		FileExclusions:  make([]string, 0),
	}

	lines := strings.Split(raw, "\n")
	volRegex := regexp.MustCompile(`(?i)volume\s+([a-zA-Z]:)`)
	exclusionActive := false

	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		lower := strings.ToLower(trimmed)

		// 1. Estado del filtro actual
		if strings.Contains(lower, "filter state") || strings.Contains(lower, "estado del filtro") {
			if strings.Contains(lower, "on") || strings.Contains(lower, "activado") || strings.Contains(lower, "habilitado") {
				s.FilterEnabled = true
			} else {
				s.FilterEnabled = false
			}
		}

		// 2. Estado del filtro próxima sesión
		if strings.Contains(lower, "next session") || strings.Contains(lower, "próxima sesión") || strings.Contains(lower, "proxima sesion") {
			if strings.Contains(lower, "on") || strings.Contains(lower, "activado") || strings.Contains(lower, "habilitado") {
				s.NextSessionState = true
			} else {
				s.NextSessionState = false
			}
		}

		// 3. Tipo de overlay
		if strings.Contains(lower, "overlay type") || strings.Contains(lower, "tipo de superposición") || strings.Contains(lower, "tipo de overlay") {
			if strings.Contains(lower, "disk") || strings.Contains(lower, "disco") {
				s.OverlayType = "DISK"
			} else {
				s.OverlayType = "RAM"
			}
		}

		// 4. Consumo de overlay
		if strings.Contains(lower, "overlay consumption") || strings.Contains(lower, "consumo de la superposición") || strings.Contains(lower, "consumo") {
			numRe := regexp.MustCompile(`(\d+)\s*(?:mb|kb|gb)?`)
			matches := numRe.FindAllStringSubmatch(lower, -1)
			if len(matches) > 0 {
				val, _ := strconv.ParseUint(matches[0][1], 10, 64)
				s.OverlayUsedMB = val
			}
			if len(matches) > 1 {
				maxVal, _ := strconv.ParseUint(matches[1][1], 10, 64)
				s.OverlayMaxMB = maxVal
			}
		}

		// 5. Tamaño máximo de overlay
		if strings.Contains(lower, "maximum overlay size") || strings.Contains(lower, "tamaño máximo de la superposición") {
			numRe := regexp.MustCompile(`(\d+)`)
			match := numRe.FindString(lower)
			if match != "" {
				val, _ := strconv.ParseUint(match, 10, 64)
				s.OverlayMaxMB = val
			}
		}

		// 6. Protección de volumen
		if volMatch := volRegex.FindStringSubmatch(trimmed); len(volMatch) > 1 {
			if strings.EqualFold(volMatch[1], targetVolume) {
				if strings.Contains(lower, "protected") || strings.Contains(lower, "protegido") {
					s.VolumeProtected = true
				}
			}
		}

		// 7. Detección de exclusiones
		if strings.Contains(lower, "file exclusions") || strings.Contains(lower, "exclusiones de archivos") {
			exclusionActive = true
			continue
		}

		if exclusionActive {
			if strings.HasPrefix(trimmed, `\`) || strings.HasPrefix(trimmed, `C:\`) || strings.HasPrefix(trimmed, `c:\`) {
				s.FileExclusions = append(s.FileExclusions, trimmed)
			} else if trimmed == "" || strings.HasSuffix(trimmed, ":") {
				// Termina bloque de exclusiones
				exclusionActive = false
			}
		}
	}

	return s
}
