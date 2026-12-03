package sysinfo

import (
	"fmt"
	"net"
	"os"
	"runtime"
	"strings"
	"time"
)

// MemoryInfo contiene métricas de memoria del sistema
type MemoryInfo struct {
	TotalMB uint64  `json:"total_mb"`
	FreeMB  uint64  `json:"free_mb"`
	UsedMB  uint64  `json:"used_mb"`
	UsagePercent float64 `json:"usage_percent"`
}

// NetworkInfo contiene detalles de red del equipo
type NetworkInfo struct {
	Hostname   string   `json:"hostname"`
	PrimaryMAC string   `json:"primary_mac"`
	IPs        []string `json:"ips"`
}

// SystemTelemetry empaqueta toda la telemetría del equipo
type SystemTelemetry struct {
	Hostname   string      `json:"hostname"`
	OS         string      `json:"os"`
	Arch       string      `json:"arch"`
	PrimaryMAC string      `json:"primary_mac"`
	IPs        []string    `json:"ips"`
	Memory     MemoryInfo  `json:"memory"`
	UptimeSec  uint64      `json:"uptime_sec"`
	Timestamp  time.Time   `json:"timestamp"`
}

var startTime = time.Now()

// CollectTelemetry recolecta métricas actuales del nodo cliente
func CollectTelemetry() (*SystemTelemetry, error) {
	hostname, _ := os.Hostname()
	netInfo := GetNetworkInfo()
	memInfo := GetMemoryInfo()

	uptimeSec := uint64(time.Since(startTime).Seconds())

	return &SystemTelemetry{
		Hostname:   hostname,
		OS:         fmt.Sprintf("%s (%s)", runtime.GOOS, runtime.Version()),
		Arch:       runtime.GOARCH,
		PrimaryMAC: netInfo.PrimaryMAC,
		IPs:        netInfo.IPs,
		Memory:     memInfo,
		UptimeSec:  uptimeSec,
		Timestamp:  time.Now().UTC(),
	}, nil
}

// GetNetworkInfo obtiene las IPs y la dirección MAC principal activa
func GetNetworkInfo() NetworkInfo {
	hostname, _ := os.Hostname()
	var ips []string
	var primaryMAC string

	ifaces, err := net.Interfaces()
	if err == nil {
		for _, iface := range ifaces {
			// Saltar interfaces loopback o inactivas
			if iface.Flags&net.FlagLoopback != 0 || iface.Flags&net.FlagUp == 0 {
				continue
			}

			addrs, err := iface.Addrs()
			if err != nil {
				continue
			}

			for _, addr := range addrs {
				ipnet, ok := addr.(*net.IPNet)
				if !ok {
					continue
				}
				ip := ipnet.IP.To4()
				if ip != nil && !ip.IsLoopback() {
					ips = append(ips, ip.String())
					if primaryMAC == "" && len(iface.HardwareAddr) > 0 {
						primaryMAC = strings.ToUpper(iface.HardwareAddr.String())
					}
				}
			}
		}
	}

	return NetworkInfo{
		Hostname:   hostname,
		PrimaryMAC: primaryMAC,
		IPs:        ips,
	}
}
