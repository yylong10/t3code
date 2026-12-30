// Package androidbridge exposes the tailnet connection to Android's Java bridge.
package androidbridge

import (
	"context"
	"io"
	"net"
	"net/http"
	"time"

	"t3code.local/windows-tailnet/androidclient"
)

type Node struct {
	client *androidclient.Client
	host   string
	http   *http.Client
}

func Start(stateDir, host string) (*Node, error) {
	client, err := androidclient.Start(stateDir, host)
	if err != nil {
		return nil, err
	}
	return &Node{client: client, host: host, http: newHTTPClient(client.DialTLS)}, nil
}

func (n *Node) AuthorizationURL() (string, error) {
	return n.client.AuthorizationURL()
}

func (n *Node) Dial() (*Stream, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	conn, err := n.client.DialTLS(ctx)
	if err != nil {
		return nil, err
	}
	return &Stream{conn: conn}, nil
}

func (n *Node) Close() error {
	n.http.CloseIdleConnections()
	return n.client.Close()
}

type Stream struct {
	conn net.Conn
}

// Read returns an empty slice on EOF. Each call has a bounded allocation.
func (s *Stream) Read() ([]byte, error) {
	buf := make([]byte, 32*1024)
	count, err := s.conn.Read(buf)
	if count > 0 || err == io.EOF {
		return buf[:count], nil
	}
	return nil, err
}

func (s *Stream) Write(data []byte) error {
	count, err := s.conn.Write(data)
	if err == nil && count != len(data) {
		return io.ErrShortWrite
	}
	return err
}

func (s *Stream) Close() error {
	return s.conn.Close()
}
