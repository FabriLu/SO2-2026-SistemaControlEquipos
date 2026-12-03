package main

import (
	"device-agent/internal/config"
	"device-agent/internal/service"
	"device-agent/internal/transport"
	"device-agent/internal/uwf"
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"syscall"
)

const (
	Version = "1.0.0-phase1"
	Banner  = `
╔═══════════════════════════════════════════════════════════════════╗
║         DEVICE RESTORE-ON-REBOOT & MANAGEMENT AGENT               ║
║              Sistemas Operativos - Versión %-12s           ║
╚═══════════════════════════════════════════════════════════════════╝
`
)

func main() {
	var (
		serviceCmd  = flag.String("service", "", "Gestión de Servicio Windows: install | uninstall | start | stop")
		configPath  = flag.String("config", "", "Ruta hacia archivo de configuración JSON personalizado")
		runConsole  = flag.Bool("run", false, "Ejecutar en modo interactivo/consola (debug)")
		forceSim    = flag.Bool("simulate", false, "Forzar modo simulación de UWF (ideal para pruebas)")
		showVersion = flag.Bool("version", false, "Muestra la versión del agente")
	)
	flag.Parse()

	if *showVersion {
		fmt.Printf("DeviceAgent versión %s\n", Version)
		return
	}

	// 1. Manejo de Comandos del Servicio de Windows
	if *serviceCmd != "" {
		handleServiceCommand(*serviceCmd)
		return
	}

	// 2. Cargar Configuración
	cfg, err := config.LoadConfig(*configPath)
	if err != nil {
		log.Fatalf("[FATAL] Error cargando configuración: %v", err)
	}

	if *forceSim {
		cfg.UwfSimulate = true
	}

	// 3. Inicializar Gestor de UWF
	uwfMgr := uwf.NewManager(cfg.ProtectedVolume, cfg.UwfSimulate)

	// 4. Detectar si corre como Servicio de Windows o Sesión Interactiva
	isInteractive, err := service.IsAnInteractiveSession()
	if err != nil {
		log.Printf("[WARN] No se pudo determinar el tipo de sesión: %v", err)
		isInteractive = true
	}

	// Si se fuerza flag -run o estamos en consola interactiva
	if *runConsole || isInteractive {
		runInteractive(cfg, uwfMgr)
		return
	}

	// Ejecución bajo Service Control Manager (SCM)
	log.Printf("[MAIN] Iniciando bajo Windows Service Control Manager...")
	if err := service.RunService(cfg, uwfMgr); err != nil {
		log.Fatalf("[FATAL] Fallo al iniciar el servicio: %v", err)
	}
}

// runInteractive ejecuta el agente en la consola actual con captura de señales (Ctrl+C)
func runInteractive(cfg *config.Config, uwfMgr *uwf.Manager) {
	fmt.Printf(Banner, Version)
	log.Printf("[MAIN] Modo Interactivo / Consola Iniciado")
	log.Printf("[MAIN] Node ID: %s", cfg.AgentID)
	log.Printf("[MAIN] Servidor: %s", cfg.ServerURL)
	log.Printf("[MAIN] Unidad Protegida: %s", cfg.ProtectedVolume)
	log.Printf("[MAIN] UWF Simulación: %v", cfg.UwfSimulate)

	// Aplicar exclusiones requeridas
	exclusions := uwfMgr.ApplyDefaultExclusions(cfg.ExclusionPaths)
	for _, res := range exclusions {
		log.Printf("[UWF-INIT] %s", res)
	}

	client := transport.NewClient(cfg, uwfMgr)
	client.Start()

	// Captura de señales para apagado limpio
	sigChan := make(chan os.Signal, 1)
	signal.Notify(sigChan, os.Interrupt, syscall.SIGTERM)

	sig := <-sigChan
	log.Printf("[MAIN] Señal recibida (%v). Finalizando agente de forma ordenada...", sig)
	client.Stop()
	log.Printf("[MAIN] Agente detenido.")
}

// handleServiceCommand gestiona las operaciones CLI de Windows Service
func handleServiceCommand(action string) {
	switch action {
	case "install":
		if err := service.InstallService(); err != nil {
			log.Fatalf("[ERROR] No se pudo instalar el servicio: %v", err)
		}
		fmt.Println("Servicio instalado exitosamente.")

	case "uninstall":
		if err := service.UninstallService(); err != nil {
			log.Fatalf("[ERROR] No se pudo desinstalar el servicio: %v", err)
		}
		fmt.Println("Servicio desinstalado exitosamente.")

	case "start":
		if err := service.StartService(); err != nil {
			log.Fatalf("[ERROR] No se pudo iniciar el servicio: %v", err)
		}
		fmt.Println("Servicio iniciado.")

	case "stop":
		if err := service.StopService(); err != nil {
			log.Fatalf("[ERROR] No se pudo detener el servicio: %v", err)
		}
		fmt.Println("Servicio detenido.")

	default:
		log.Fatalf("Acción de servicio desconocida: '%s'. Use install, uninstall, start o stop.", action)
	}
}
