//go:build windows

package sysinfo

import (
	"syscall"
	"unsafe"
)

type memoryStatusEx struct {
	cbSize                  uint32
	dwMemoryLoad            uint32
	ullTotalPhys            uint64
	ullAvailPhys            uint64
	ullTotalPageFile        uint64
	ullAvailPageFile        uint64
	ullTotalVirtual         uint64
	ullAvailVirtual         uint64
	ullAvailExtendedVirtual uint64
}

var (
	kernel32              = syscall.NewLazyDLL("kernel32.dll")
	globalMemoryStatusEx  = kernel32.NewProc("GlobalMemoryStatusEx")
	getTickCount64        = kernel32.NewProc("GetTickCount64")
)

// GetMemoryInfo obtiene la memoria física en Windows usando GlobalMemoryStatusEx
func GetMemoryInfo() MemoryInfo {
	var mem memoryStatusEx
	mem.cbSize = uint32(unsafe.Sizeof(mem))

	r, _, _ := globalMemoryStatusEx.Call(uintptr(unsafe.Pointer(&mem)))
	if r == 0 {
		return MemoryInfo{TotalMB: 4096, FreeMB: 2048, UsedMB: 2048, UsagePercent: 50.0}
	}

	totalMB := mem.ullTotalPhys / (1024 * 1024)
	freeMB := mem.ullAvailPhys / (1024 * 1024)
	usedMB := totalMB - freeMB
	var percent float64
	if totalMB > 0 {
		percent = float64(usedMB) / float64(totalMB) * 100.0
	}

	return MemoryInfo{
		TotalMB:      totalMB,
		FreeMB:       freeMB,
		UsedMB:       usedMB,
		UsagePercent: percent,
	}
}

// GetSystemUptime obtiene el tiempo activo en segundos desde el arranque del SO
func GetSystemUptime() uint64 {
	r, _, _ := getTickCount64.Call()
	return uint64(r / 1000)
}
