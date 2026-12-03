//go:build windows

package service

import (
	"device-agent/internal/config"
	"device-agent/internal/transport"
	"device-agent/internal/uwf"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"time"

	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/eventlog"
	"golang.org/x/sys/windows/svc/mgr"
)

type agentService struct {
	cfg    *config.Config
	client *transport.Client
	uwfMgr *uwf.Manager
}

// IsAnInteractiveSession detecta si se ejecuta interactivamente desde consola o bajo Service Control Manager
func IsAnInteractiveSession() (bool, error) {
	isService, err := svc.IsWindowsService()
	if err != nil {
		return false, err
	}
	return !isService, nil
}

// RunService ejecuta el despachador de Servicio de Windows
func RunService(cfg *config.Config, uwfMgr *uwf.Manager) error {
	client := transport.NewClient(cfg, uwfMgr)
	s := &agentService{
		cfg:    cfg,
		client: client,
		uwfMgr: uwfMgr,
	}

	return svc.Run(ServiceName, s)
}

// Execute implementa svc.Handler para responder a eventos del SCM de Windows
func (s *agentService) Execute(args []string, r <-chan svc.ChangeRequest, changes chan<- svc.Status) (ssec bool, errno uint32) {
	const cmdsAccepted = svc.AcceptStop | svc.AcceptShutdown
	changes <- svc.Status{State: svc.StartPending}

	// Iniciar cliente de transporte en segundo plano
	s.client.Start()

	// Aplicar exclusiones predeterminadas de carpetas
	s.uwfMgr.ApplyDefaultExclusions(s.cfg.ExclusionPaths)

	changes <- svc.Status{State: svc.Running, Accepts: cmdsAccepted}
	log.Printf("[Service] Servicio %s iniciado en estado RUNNING.", ServiceName)

	for {
		select {
		case c := <-r:
			switch c.Cmd {
			case svc.Interrogate:
				changes <- c.CurrentStatus
			case svc.Stop, svc.Shutdown:
				log.Printf("[Service] Recibida orden de parada: %v", c.Cmd)
				changes <- svc.Status{State: svc.StopPending}
				s.client.Stop()
				return
			default:
				log.Printf("[Service] Solicitud de control inesperada #%d", c)
			}
		}
	}
}

// InstallService registra el binario actual como servicio nativo en Windows SCM
func InstallService() error {
	exePath, err := os.Executable()
	if err != nil {
		return err
	}
	exePath, err = filepath.Abs(exePath)
	if err != nil {
		return err
	}

	m, err := mgr.Connect()
	if err != nil {
		return fmt.Errorf("no se pudo conectar al Service Control Manager: %w", err)
	}
	defer m.Disconnect()

	s, err := m.OpenService(ServiceName)
	if err == nil {
		s.Close()
		return fmt.Errorf("el servicio %s ya se encuentra instalado", ServiceName)
	}

	cfg := mgr.Config{
		DisplayName:  ServiceDisplayName,
		Description:  ServiceDescription,
		StartType:    mgr.StartAutomatic,
		DelayedAutoStart: true,
	}

	s, err = m.CreateService(ServiceName, exePath, cfg)
	if err != nil {
		return fmt.Errorf("error creando servicio: %w", err)
	}
	defer s.Close()

	// Registrar fuente en el visor de eventos
	_ = eventlog.InstallAsEventCreate(ServiceName, eventlog.Error|eventlog.Warning|eventlog.Info)

	log.Printf("[Service] ¡Servicio %s instalado exitosamente!", ServiceName)
	return nil
}

// UninstallService desregistra el servicio del SCM
func UninstallService() error {
	m, err := mgr.Connect()
	if err != nil {
		return fmt.Errorf("no se pudo conectar al SCM: %w", err)
	}
	defer m.Disconnect()

	s, err := m.OpenService(ServiceName)
	if err != nil {
		return fmt.Errorf("el servicio no está instalado: %w", err)
	}
	defer s.Close()

	// Detener si está corriendo
	status, err := s.Control(svc.Stop)
	if err == nil {
		time.Sleep(1 * time.Second)
		for status.State != svc.Stopped {
			time.Sleep(300 * time.Millisecond)
			status, err = s.Query()
			if err != nil {
				break
			}
		}
	}

	err = s.Delete()
	if err != nil {
		return fmt.Errorf("error al eliminar servicio: %w", err)
	}

	_ = eventlog.Remove(ServiceName)
	log.Printf("[Service] Servicio %s desinstalado con éxito.", ServiceName)
	return nil
}

// StartService inicia el servicio instalado
func StartService() error {
	m, err := mgr.Connect()
	if err != nil {
		return err
	}
	defer m.Disconnect()

	s, err := m.OpenService(ServiceName)
	if err != nil {
		return err
	}
	defer s.Close()

	return s.Start()
}

// StopService detiene el servicio en ejecución
func StopService() error {
	m, err := mgr.Connect()
	if err != nil {
		return err
	}
	defer m.Disconnect()

	s, err := m.OpenService(ServiceName)
	if err != nil {
		return err
	}
	defer s.Close()

	_, err = s.Control(svc.Stop)
	return err
}
