//go:build !windows

package service

import (
	"device-agent/internal/config"
	"device-agent/internal/transport"
	"device-agent/internal/uwf"
	"fmt"
)

func IsAnInteractiveSession() (bool, error) {
	return true, nil
}

func RunService(cfg *config.Config, uwfMgr *uwf.Manager) error {
	client := transport.NewClient(cfg, uwfMgr)
	client.Start()
	select {}
}

func InstallService() error {
	return fmt.Errorf("la instalación de servicios solo está soportada en Windows")
}

func UninstallService() error {
	return fmt.Errorf("la desinstalación de servicios solo está soportada en Windows")
}

func StartService() error {
	return fmt.Errorf("iniciar servicio solo está soportado en Windows")
}

func StopService() error {
	return fmt.Errorf("detener servicio solo está soportado en Windows")
}
