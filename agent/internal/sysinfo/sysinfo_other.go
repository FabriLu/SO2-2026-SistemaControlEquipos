//go:build !windows

package sysinfo

import "runtime"

// GetMemoryInfo proporciona valores simulados si no se compila para Windows
func GetMemoryInfo() MemoryInfo {
	var m runtime.MemStats
	runtime.ReadMemStats(&m)

	totalMB := uint64(8192)
	usedMB := m.Alloc / (1024 * 1024)
	freeMB := totalMB - usedMB
	percent := float64(usedMB) / float64(totalMB) * 100.0

	return MemoryInfo{
		TotalMB:      totalMB,
		FreeMB:       freeMB,
		UsedMB:       usedMB,
		UsagePercent: percent,
	}
}

// GetSystemUptime proporciona un fallback de tiempo activo
func GetSystemUptime() uint64 {
	return 3600
}
