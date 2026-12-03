package transport

import (
	"crypto/tls"
	"device-agent/internal/config"
	"device-agent/internal/screen"
	"device-agent/internal/sysinfo"
	"device-agent/internal/uwf"
	"encoding/json"
	"fmt"
	"log"
	"math/rand"
	"net/http"
	"net/url"
	"os/exec"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// Client gestiona la conexión de transporte WebSocket persistente y el ciclo de vida del agente
type Client struct {
	cfg        *config.Config
	uwfManager *uwf.Manager
	conn       *websocket.Conn
	mu         sync.Mutex
	stopChan   chan struct{}
	doneChan   chan struct{}
	connected  bool
}

// NewClient inicializa un nuevo cliente de transporte
func NewClient(cfg *config.Config, uwfMgr *uwf.Manager) *Client {
	return &Client{
		cfg:        cfg,
		uwfManager: uwfMgr,
		stopChan:   make(chan struct{}),
		doneChan:   make(chan struct{}),
	}
}

// Start inicia el bucle principal de conexión con reconexión exponencial y jitter
func (c *Client) Start() {
	go c.lifecycleLoop()
}

// Stop finaliza limpiamente el cliente
func (c *Client) Stop() {
	close(c.stopChan)
	c.mu.Lock()
	if c.conn != nil {
		_ = c.conn.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, "agente deteniéndose"))
		_ = c.conn.Close()
	}
	c.mu.Unlock()
	<-c.doneChan
}

// lifecycleLoop maneja intentos de reconexión continua con backoff exponencial y jitter
func (c *Client) lifecycleLoop() {
	defer close(c.doneChan)

	attempt := 0
	initialDelay := 1 * time.Second
	maxDelay := time.Duration(c.cfg.MaxReconnectDelaySec) * time.Second

	for {
		select {
		case <-c.stopChan:
			log.Println("[Transport] Deteniendo bucle de conexión.")
			return
		default:
		}

		log.Printf("[Transport] Conectando a %s (intento %d)...", c.cfg.ServerURL, attempt+1)
		err := c.connectAndRun()
		if err != nil {
			log.Printf("[Transport] Desconexión / Error: %v", err)
		}

		select {
		case <-c.stopChan:
			return
		default:
		}

		// Cálculo de Exponential Backoff con Jitter
		// backoff = min(initial * 2^attempt, maxDelay) + jitter
		backoff := initialDelay * (1 << attempt)
		if backoff > maxDelay || backoff <= 0 {
			backoff = maxDelay
		}

		// Jitter aleatorio: entre 0 y el 25% del backoff actual
		var jitter time.Duration
		if backoff > 0 {
			jitter = time.Duration(rand.Int63n(int64(backoff / 4)))
		}
		sleepTime := backoff + jitter

		log.Printf("[Transport] Esperando reconexión en %v...", sleepTime.Round(time.Millisecond))
		select {
		case <-c.stopChan:
			return
		case <-time.After(sleepTime):
		}

		if attempt < 6 {
			attempt++
		}
	}
}

// connectAndRun establece el WebSocket, realiza el Handshake y gestiona lecturas/escrituras
func (c *Client) connectAndRun() error {
	u, err := url.Parse(c.cfg.ServerURL)
	if err != nil {
		return fmt.Errorf("URL inválida de servidor: %w", err)
	}

	dialer := websocket.Dialer{
		HandshakeTimeout: 10 * time.Second,
		TLSClientConfig: &tls.Config{
			InsecureSkipVerify: true, // Permitir certificados autofirmados en entornos de laboratorio
		},
	}

	header := http.Header{}
	header.Set("X-Agent-ID", c.cfg.AgentID)
	header.Set("Authorization", "Bearer "+c.cfg.AuthToken)

	conn, resp, err := dialer.Dial(u.String(), header)
	if err != nil {
		if resp != nil {
			return fmt.Errorf("fallo handshake WebSocket (HTTP %d): %w", resp.StatusCode, err)
		}
		return fmt.Errorf("fallo conexión con servidor: %w", err)
	}

	c.mu.Lock()
	c.conn = conn
	c.connected = true
	c.mu.Unlock()

	defer func() {
		c.mu.Lock()
		c.connected = false
		if c.conn != nil {
			_ = c.conn.Close()
			c.conn = nil
		}
		c.mu.Unlock()
	}()

	log.Printf("[Transport] ¡Conexión establecida con éxito con el Servidor Central!")

	// 1. Enviar Handshake Inicial con Telemetría y Configuración UWF
	if err := c.sendHandshake(); err != nil {
		return fmt.Errorf("error al enviar handshake: %w", err)
	}

	// 2. Canales para control de gorutinas de sesión
	errChan := make(chan error, 2)
	sessionStop := make(chan struct{})
	defer close(sessionStop)

	// 3. Iniciar rutina de Telemetría periódica
	go c.telemetryLoop(sessionStop, errChan)

	// 4. Iniciar bucle de lectura de comandos del servidor
	go c.readPump(sessionStop, errChan)

	// Esperar error o detención
	select {
	case <-c.stopChan:
		return nil
	case err := <-errChan:
		return err
	}
}

// sendHandshake envía los metadatos iniciales del equipo al conectarse
func (c *Client) sendHandshake() error {
	netInfo := sysinfo.GetNetworkInfo()
	memInfo := sysinfo.GetMemoryInfo()
	uwfStatus, _ := c.uwfManager.GetStatus()

	payload := HandshakePayload{
		AgentID:    c.cfg.AgentID,
		Hostname:   netInfo.Hostname,
		PrimaryMAC: netInfo.PrimaryMAC,
		IPs:        netInfo.IPs,
		OS:         "Windows",
		Arch:       "amd64",
		AuthToken:  c.cfg.AuthToken,
		UWF:        uwfStatus,
		Memory:     memInfo,
	}

	return c.sendEnvelope(TypeHandshake, payload)
}

// telemetryLoop transmite telemetría en vivo periódicamente
func (c *Client) telemetryLoop(stopChan <-chan struct{}, errChan chan<- error) {
	ticker := time.NewTicker(time.Duration(c.cfg.TelemetryIntervalSec) * time.Second)
	defer ticker.Stop()

	for {
		select {
		case <-stopChan:
			return
		case <-ticker.C:
			uwfStatus, _ := c.uwfManager.GetStatus()
			memInfo := sysinfo.GetMemoryInfo()
			uptime := sysinfo.GetSystemUptime()
			netInfo := sysinfo.GetNetworkInfo()

			telemetry := TelemetryPayload{
				AgentID:   c.cfg.AgentID,
				Hostname:  netInfo.Hostname,
				Memory:    memInfo,
				UptimeSec: uptime,
				UWF:       uwfStatus,
				Timestamp: time.Now().UTC(),
			}

			if err := c.sendEnvelope(TypeTelemetry, telemetry); err != nil {
				select {
				case errChan <- fmt.Errorf("fallo al enviar telemetría: %w", err):
				default:
				}
				return
			}
		}
	}
}

// readPump lee mensajes continuos del servidor y despacha comandos
func (c *Client) readPump(stopChan <-chan struct{}, errChan chan<- error) {
	for {
		select {
		case <-stopChan:
			return
		default:
		}

		c.conn.SetReadDeadline(time.Now().Add(60 * time.Second))
		_, message, err := c.conn.ReadMessage()
		if err != nil {
			select {
			case errChan <- fmt.Errorf("error de lectura en socket: %w", err):
			default:
			}
			return
		}

		var env Envelope
		if err := json.Unmarshal(message, &env); err != nil {
			log.Printf("[Transport] Mensaje JSON malformado recibido: %v", err)
			continue
		}

		switch env.Type {
		case TypeHeartbeat:
			// Responder ping/pong si es necesario
			_ = c.sendEnvelope(TypeHeartbeat, map[string]string{"status": "alive"})

		case TypeCommand:
			var cmd CommandPayload
			if err := json.Unmarshal(env.Payload, &cmd); err != nil {
				log.Printf("[Transport] Carga de comando inválida: %v", err)
				continue
			}

			go c.handleCommand(cmd)

		default:
			log.Printf("[Transport] Mensaje no reconocido: %s", env.Type)
		}
	}
}

// handleCommand procesa comandos de administración y congelamiento
func (c *Client) handleCommand(cmd CommandPayload) {
	log.Printf("[Command] Ejecutando comando recibido: [%s] (ID: %s)", cmd.Action, cmd.CommandID)

	ack := CommandAckPayload{
		CommandID: cmd.CommandID,
		Action:    cmd.Action,
		Success:   true,
		Timestamp: time.Now().UTC(),
	}

	actionUpper := strings.ToUpper(strings.TrimSpace(cmd.Action))
	switch actionUpper {
	case "FREEZE":
		out, err := c.uwfManager.EnableFilter()
		if err != nil {
			ack.Success = false
			ack.ErrorMessage = err.Error()
			ack.Output = out
		} else {
			ack.Output = fmt.Sprintf("UWF Habilitado para la próxima sesión. %s", out)
			ack.NeedsRestart = true
		}

	case "UNFREEZE":
		out, err := c.uwfManager.DisableFilter()
		if err != nil {
			ack.Success = false
			ack.ErrorMessage = err.Error()
			ack.Output = out
		} else {
			ack.Output = fmt.Sprintf("UWF Deshabilitado (Modo Mantenimiento). %s", out)
			ack.NeedsRestart = true
		}

	case "REBOOT":
		ack.Output = "Reiniciando equipo en 3 segundos..."
		_ = c.sendEnvelope(TypeCommandAck, ack)
		time.Sleep(500 * time.Millisecond)
		c.executeSystemPowerAction("reboot")
		return

	case "SHUTDOWN":
		ack.Output = "Apagando equipo en 3 segundos..."
		_ = c.sendEnvelope(TypeCommandAck, ack)
		time.Sleep(500 * time.Millisecond)
		c.executeSystemPowerAction("shutdown")
		return

	case "STATUS":
		st, err := c.uwfManager.GetStatus()
		if err != nil {
			ack.Success = false
			ack.ErrorMessage = err.Error()
		} else {
			stJSON, _ := json.Marshal(st)
			ack.Output = string(stJSON)
		}

	case "ADD_EXCLUSION":
		path := cmd.Params["path"]
		if path == "" {
			ack.Success = false
			ack.ErrorMessage = "Parámetro 'path' es requerido para ADD_EXCLUSION"
		} else {
			out, err := c.uwfManager.AddFileExclusion(path)
			if err != nil {
				ack.Success = false
				ack.ErrorMessage = err.Error()
			}
			ack.Output = out
		}

	case "SCREENSHOT":
		screenData, err := screen.CaptureDesktop()
		if err != nil {
			ack.Success = false
			ack.ErrorMessage = fmt.Sprintf("Error capturando escritorio: %v", err)
		} else {
			ack.Output = screenData
			ack.Screenshot = screenData
		}

	default:
		ack.Success = false
		ack.ErrorMessage = fmt.Sprintf("Comando no soportado: %s", cmd.Action)
	}

	// Enviar respuesta ACK al servidor
	if err := c.sendEnvelope(TypeCommandAck, ack); err != nil {
		log.Printf("[Transport] Error al enviar ACK: %v", err)
	}
}

// executeSystemPowerAction ejecuta reinicio o apagado seguro en Windows
func (c *Client) executeSystemPowerAction(action string) {
	var args []string
	if action == "reboot" {
		args = []string{"/r", "/t", "3", "/c", "Reinicio solicitado por Servidor Central (Restore-on-Reboot)"}
	} else {
		args = []string{"/s", "/t", "3", "/c", "Apagado solicitado por Servidor Central"}
	}

	cmd := exec.Command("shutdown.exe", args...)
	if err := cmd.Run(); err != nil {
		log.Printf("[System] Falló la ejecución de shutdown.exe (%s): %v", action, err)
	}
}

// sendEnvelope serializa y transmite un paquete envelope por el socket con mutex de concurrencia
func (c *Client) sendEnvelope(msgType MessageType, payload interface{}) error {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.conn == nil || !c.connected {
		return fmt.Errorf("socket no conectado")
	}

	rawPayload, err := json.Marshal(payload)
	if err != nil {
		return fmt.Errorf("error serializando payload: %w", err)
	}

	env := Envelope{
		Type:      msgType,
		AgentID:   c.cfg.AgentID,
		Timestamp: time.Now().UTC(),
		Payload:   rawPayload,
	}

	data, err := json.Marshal(env)
	if err != nil {
		return fmt.Errorf("error serializando envelope: %w", err)
	}

	c.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
	return c.conn.WriteMessage(websocket.TextMessage, data)
}
