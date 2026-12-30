package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"tailscale.com/feature/buildfeatures"
	"tailscale.com/tsnet"
)

func main() {
	stateDir := flag.String("state-dir", "", "private directory for the Tailscale node identity")
	port := flag.Int("backend-port", 0, "port of the existing T3 loopback server")
	hostname := flag.String("hostname", "t3-code", "Tailscale device name")
	flag.Parse()
	if *stateDir == "" || *port < 1 || *port > 65535 {
		log.Fatal("state-dir and a valid backend-port are required")
	}
	if err := run(*stateDir, *port, *hostname); err != nil {
		log.Fatal(err)
	}
}

func run(stateDir string, port int, hostname string) error {
	if buildfeatures.HasLogTail {
		return errors.New("embedded Tailscale requires a build without log upload")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	node := &tsnet.Server{
		Dir:      stateDir,
		Hostname: hostname,
		UserLogf: log.Printf,
	}
	defer node.Close()

	authContext, stopAuthorization := context.WithCancel(ctx)
	defer stopAuthorization()
	if runtime.GOOS == "windows" {
		client, err := node.LocalClient()
		if err != nil {
			return fmt.Errorf("initialize embedded Tailscale authorization: %w", err)
		}
		go openAuthorizationWhenReady(authContext, stateDir, func() string {
			status, err := client.StatusWithoutPeers(authContext)
			if err != nil {
				return ""
			}
			return status.AuthURL
		})
	}

	status, err := node.Up(ctx)
	stopAuthorization()
	if err != nil {
		return fmt.Errorf("start embedded Tailscale node: %w", err)
	}
	if status.Self == nil || status.Self.DNSName == "" {
		return errors.New("embedded node has no DNS name")
	}
	listener, err := node.ListenTLS("tcp", ":443")
	if err != nil {
		return fmt.Errorf("start tailnet HTTPS listener: %w", err)
	}
	defer listener.Close()
	// Record connection phases locally without recording peer addresses, headers, or URLs.
	recordPhase := func(phase string) {
		file, err := os.OpenFile(filepath.Join(stateDir, "connection.phase"), os.O_WRONLY|os.O_CREATE|os.O_APPEND, 0600)
		if err != nil {
			return
		}
		defer file.Close()
		_, _ = fmt.Fprintf(file, "%s %s\n", time.Now().UTC().Format(time.RFC3339Nano), phase)
	}
	proxy := newBackendProxy(port)
	server := &http.Server{
		Handler: http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
			recordPhase("http-request")
			proxy.ServeHTTP(response, request)
		}),
		ConnState: func(_ net.Conn, state http.ConnState) {
			if state == http.StateNew {
				recordPhase("tcp-accepted")
			}
		},
		ReadHeaderTimeout: 10 * time.Second,
	}
	defer server.Close()
	go func() {
		<-ctx.Done()
		_ = server.Close()
	}()

	client, err := node.LocalClient()
	if err != nil {
		return fmt.Errorf("initialize tailnet HTTPS certificate client: %w", err)
	}
	dnsName := strings.TrimSuffix(status.Self.DNSName, ".")
	go func() {
		for {
			certContext, cancel := context.WithTimeout(ctx, 90*time.Second)
			_, _, err := client.CertPair(certContext, dnsName)
			cancel()
			if err == nil {
				fmt.Printf("https://%s\n", dnsName)
				return
			}
			log.Print("Embedded HTTPS certificate is not ready")
			select {
			case <-ctx.Done():
				return
			case <-time.After(30 * time.Second):
			}
		}
	}()
	if err := server.Serve(listener); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

func openAuthorizationWhenReady(ctx context.Context, stateDir string, authURL func() string) {
	// Allow reopening a pending authorization locally if the browser could not launch.
	pendingPath := filepath.Join(stateDir, "authorization.pending")
	defer os.Remove(pendingPath)
	attempted := ""
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			link := authURL()
			if !isAuthorizationURL(link) || link == attempted {
				continue
			}
			attempted = link
			_ = os.WriteFile(pendingPath, []byte(link), 0600)
			// Use the user's default browser without passing the URL through a command shell.
			executable := filepath.Join(os.Getenv("SystemRoot"), "System32", "rundll32.exe")
			if filepath.IsAbs(executable) {
				_ = exec.CommandContext(ctx, executable, "url.dll,FileProtocolHandler", link).Run()
			}
		}
	}
}

func isAuthorizationURL(raw string) bool {
	link, err := url.Parse(raw)
	return err == nil && link.Scheme == "https" &&
		link.Host == "login.tailscale.com" && link.User == nil && link.Path != ""
}

func newBackendProxy(port int) *httputil.ReverseProxy {
	backend := &url.URL{Scheme: "http", Host: net.JoinHostPort("127.0.0.1", strconv.Itoa(port))}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	return &httputil.ReverseProxy{Transport: transport,
		Rewrite: func(request *httputil.ProxyRequest) {
			request.SetURL(backend)
			request.Out.Host = request.In.Host
			request.SetXForwarded()
		},
	}

}
