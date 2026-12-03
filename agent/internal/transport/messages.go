package transport

import (
	"device-agent/internal/sysinfo"
	"device-agent/internal/uwf"
	"encoding/json"
	"time"
)

// MessageType define los tipos de paquetes en el canal WebSocket
type MessageType string

const (
	TypeHandshake   MessageType = "HANDSHAKE"
	TypeHeartbeat   MessageType = "HEARTBEAT"
	TypeTelemetry   MessageType = "TELEMETRY"
	TypeCommand     MessageType = "COMMAND"
	TypeCommandAck  MessageType = "COMMAND_ACK"
	TypeError       MessageType = "ERROR"
)

// Envelope es el contenedor base de todos los mensajes
type Envelope struct {
	Type      MessageType     `json:"type"`
	AgentID   string          `json:"agent_id"`
	Timestamp time.Time       `json:"timestamp"`
	Payload   json.RawMessage `json:"payload"`
}

// HandshakePayload enviado por el agente al conectarse
type HandshakePayload struct {
	AgentID    string            `json:"agent_id"`
	Hostname   string            `json:"hostname"`
	PrimaryMAC string            `json:"primary_mac"`
	IPs        []string          `json:"ips"`
	OS         string            `json:"os"`
	Arch       string            `json:"arch"`
	AuthToken  string            `json:"auth_token"`
	UWF        *uwf.Status       `json:"uwf"`
	Memory     sysinfo.MemoryInfo `json:"memory"`
}

// TelemetryPayload enviado periódicamente con métricas en vivo
type TelemetryPayload struct {
	AgentID   string             `json:"agent_id"`
	Hostname  string             `json:"hostname"`
	Memory    sysinfo.MemoryInfo `json:"memory"`
	UptimeSec uint64             `json:"uptime_sec"`
	UWF       *uwf.Status        `json:"uwf"`
	Timestamp time.Time          `json:"timestamp"`
}

// CommandPayload recibido del servidor
type CommandPayload struct {
	CommandID string            `json:"command_id"`
	Action    string            `json:"action"` // REBOOT, SHUTDOWN, FREEZE, UNFREEZE, STATUS, EXCLUDE
	Params    map[string]string `json:"params,omitempty"`
}

// CommandAckPayload enviado de regreso tras ejecutar un comando
type CommandAckPayload struct {
	CommandID    string    `json:"command_id"`
	Action       string    `json:"action"`
	Success      bool      `json:"success"`
	Output       string    `json:"output"`
	Screenshot   string    `json:"screenshot,omitempty"`
	ErrorMessage string    `json:"error_message,omitempty"`
	NeedsRestart bool      `json:"needs_restart"`
	Timestamp    time.Time `json:"timestamp"`
}
