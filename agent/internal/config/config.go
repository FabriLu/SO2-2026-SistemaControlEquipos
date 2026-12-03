package config

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Config define la configuración del agente cliente.
type Config struct {
	ServerURL             string        `json:"server_url"`
	AgentID               string        `json:"agent_id"`
	AuthToken             string        `json:"auth_token"`
	HeartbeatIntervalSec  int           `json:"heartbeat_interval_sec"`
	TelemetryIntervalSec  int           `json:"telemetry_interval_sec"`
	ProtectedVolume       string        `json:"protected_volume"`
	UwfSimulate           bool          `json:"uwf_simulate"`
	ExclusionPaths        []string      `json:"exclusion_paths"`
	MaxReconnectDelaySec  int           `json:"max_reconnect_delay_sec"`
	InitialReconnectDelay time.Duration `json:"-"`
}

// DefaultConfig genera la configuración predeterminada para Windows.
func DefaultConfig() *Config {
	return &Config{
		ServerURL:            "ws://127.0.0.1:8080/ws/agent",
		AgentID:              generateDefaultAgentID(),
		AuthToken:            "secret-token-demo",
		HeartbeatIntervalSec: 10,
		TelemetryIntervalSec: 5,
		ProtectedVolume:      "C:",
		UwfSimulate:          false,
		ExclusionPaths: []string{
			`C:\Program Files\DeviceAgent`,
			`C:\ProgramData\DeviceAgent`,
		},
		MaxReconnectDelaySec:  60,
		InitialReconnectDelay: 1 * time.Second,
	}
}

// LoadConfig carga la configuración buscando en la ruta especificada, en ProgramData o localmente.
func LoadConfig(customPath string) (*Config, error) {
	cfg := DefaultConfig()

	candidatePaths := []string{}
	if customPath != "" {
		candidatePaths = append(candidatePaths, customPath)
	}

	// Rutas estándar de Windows y locales
	candidatePaths = append(candidatePaths,
		filepath.Join(os.Getenv("ProgramData"), "DeviceAgent", "config.json"),
		"config.json",
		filepath.Join(".", "config", "config.json"),
	)

	var foundPath string
	for _, p := range candidatePaths {
		if p == "" {
			continue
		}
		if _, err := os.Stat(p); err == nil {
			foundPath = p
			break
		}
	}

	if foundPath != "" {
		data, err := os.ReadFile(foundPath)
		if err == nil {
			_ = json.Unmarshal(data, cfg)
		}
	}

	// Sobrescribir con Variables de Entorno si existen
	if envServer := os.Getenv("DEVICE_AGENT_SERVER_URL"); envServer != "" {
		cfg.ServerURL = envServer
	}
	if envID := os.Getenv("DEVICE_AGENT_ID"); envID != "" {
		cfg.AgentID = envID
	}
	if envToken := os.Getenv("DEVICE_AGENT_AUTH_TOKEN"); envToken != "" {
		cfg.AuthToken = envToken
	}
	if envSim := os.Getenv("DEVICE_AGENT_SIMULATE_UWF"); envSim == "true" || envSim == "1" {
		cfg.UwfSimulate = true
	}
	if envVol := os.Getenv("DEVICE_AGENT_PROTECTED_VOLUME"); envVol != "" {
		cfg.ProtectedVolume = envVol
	}

	if cfg.HeartbeatIntervalSec <= 0 {
		cfg.HeartbeatIntervalSec = 10
	}
	if cfg.TelemetryIntervalSec <= 0 {
		cfg.TelemetryIntervalSec = 5
	}
	if cfg.MaxReconnectDelaySec <= 0 {
		cfg.MaxReconnectDelaySec = 60
	}

	return cfg, nil
}

// SaveConfig guarda la configuración en disco garantizando que la carpeta exista.
func (c *Config) SaveConfig(targetPath string) error {
	dir := filepath.Dir(targetPath)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return fmt.Errorf("no se pudo crear directorio de configuracion: %w", err)
	}

	data, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}

	return os.WriteFile(targetPath, data, 0644)
}

// generateDefaultAgentID genera un identificador único determinista a partir del hostname y MAC
func generateDefaultAgentID() string {
	hostname, _ := os.Hostname()
	if hostname == "" {
		hostname = "win-station"
	}

	var macStr string
	interfaces, err := net.Interfaces()
	if err == nil {
		for _, iface := range interfaces {
			if len(iface.HardwareAddr) > 0 && !strings.Contains(strings.ToLower(iface.Name), "loopback") {
				macStr = iface.HardwareAddr.String()
				break
			}
		}
	}

	seed := fmt.Sprintf("%s-%s", hostname, macStr)
	hash := sha256.Sum256([]byte(seed))
	shortHex := hex.EncodeToString(hash[:])[:8]

	return fmt.Sprintf("node-%s-%s", strings.ToLower(hostname), shortHex)
}
