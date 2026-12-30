// Package androidclient supplies a userspace, application-only tailnet transport.
package androidclient

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"tailscale.com/feature/buildfeatures"
	"tailscale.com/tsnet"
)

var tailnetHost = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.ts\.net$`)

// Client dials one paired T3 host and opens no local listening sockets.
type Client struct {
	node *tsnet.Server
	host string
}

func Start(stateDir, host string) (*Client, error) {
	if buildfeatures.HasLogTail {
		return nil, errors.New("embedded Tailscale requires a build without log upload")
	}
	if !filepath.IsAbs(stateDir) || !tailnetHost.MatchString(host) {
		return nil, errors.New("an absolute state directory and a Tailscale DNS host are required")
	}
	node := &tsnet.Server{Dir: stateDir, Hostname: "t3-code-android", UserLogf: func(string, ...any) {}}
	if err := node.Start(); err != nil {
		_ = node.Close()
		return nil, err
	}
	return &Client{node: node, host: host}, nil
}

// AuthorizationURL is intended for the local sign-in UI only.
func (c *Client) AuthorizationURL() (string, error) {
	local, err := c.node.LocalClient()
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	status, err := local.Status(ctx)
	if err != nil {
		return "", err
	}
	return status.AuthURL, nil
}

func (c *Client) DialTLS(ctx context.Context) (net.Conn, error) {
	local, err := c.node.LocalClient()
	if err != nil {
		return nil, fmt.Errorf("tailnet local status: %w", err)
	}
	statusCtx, cancelStatus := context.WithTimeout(ctx, time.Second)
	status, err := local.Status(statusCtx)
	cancelStatus()
	if err != nil {
		return nil, fmt.Errorf("tailnet local status: %w", err)
	}
	if status.BackendState != "Running" {
		return nil, fmt.Errorf("tailnet dial (%s): node is not online", status.BackendState)
	}

	address := ""
	for _, peer := range status.Peer {
		if !strings.EqualFold(strings.TrimSuffix(peer.DNSName, "."), c.host) {
			continue
		}
		for _, ip := range peer.TailscaleIPs {
			if address == "" || ip.Is4() {
				address = ip.String()
			}
			if ip.Is4() {
				break
			}
		}
		break
	}
	if address == "" {
		return nil, errors.New("tailnet peer missing from network map")
	}

	dialCtx, cancelDial := context.WithTimeout(ctx, 4*time.Second)
	conn, err := c.node.Dial(dialCtx, "tcp", net.JoinHostPort(address, "443"))
	cancelDial()
	if err != nil {
		return nil, fmt.Errorf("tailnet dial (Running): %w", err)
	}
	secured := tls.Client(conn, &tls.Config{ServerName: c.host, MinVersion: tls.VersionTLS12})
	handshakeCtx, cancelHandshake := context.WithTimeout(ctx, 4*time.Second)
	defer cancelHandshake()
	if err := secured.HandshakeContext(handshakeCtx); err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("tailnet TLS handshake: %w", err)
	}
	return secured, nil
}

func (c *Client) Close() error {
	return c.node.Close()
}
