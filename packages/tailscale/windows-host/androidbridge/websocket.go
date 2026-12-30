package androidbridge

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/coder/websocket"
)

const maxMessageBytes = 16 << 20

// OpenWebSocket keeps the original HTTPS authority and uses the app's tailnet node.
func (n *Node) OpenWebSocket(path, authorization string) (*WebSocket, error) {
	address, err := n.endpoint(path)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	headers := make(http.Header)
	if authorization != "" {
		headers.Set("Authorization", authorization)
	}
	conn, _, err := websocket.Dial(ctx, address, &websocket.DialOptions{
		HTTPClient: n.http,
		HTTPHeader: headers,
	})
	if err != nil {
		return nil, err
	}
	conn.SetReadLimit(maxMessageBytes)
	return &WebSocket{conn: conn}, nil
}

func (n *Node) endpoint(path string) (string, error) {
	ref, err := url.ParseRequestURI(path)
	if err != nil || !strings.HasPrefix(path, "/") || strings.HasPrefix(path, "//") {
		return "", errors.New("request must use a host-relative path")
	}
	return (&url.URL{Scheme: "https", Host: n.host, Path: ref.Path, RawPath: ref.RawPath, RawQuery: ref.RawQuery}).String(), nil
}

type WebSocket struct {
	conn *websocket.Conn
}

type Frame struct {
	Text     string
	Binary   []byte
	IsBinary bool
}

func (s *WebSocket) ReadFrame() (*Frame, error) {
	kind, payload, err := s.conn.Read(context.Background())
	if err != nil {
		return nil, err
	}
	if kind == websocket.MessageBinary {
		return &Frame{Binary: payload, IsBinary: true}, nil
	}
	return &Frame{Text: string(payload)}, nil
}

func (s *WebSocket) Write(text string) error {
	return s.write(websocket.MessageText, []byte(text))
}

func (s *WebSocket) WriteBinary(data []byte) error {
	return s.write(websocket.MessageBinary, data)
}

func (s *WebSocket) write(kind websocket.MessageType, data []byte) error {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	return s.conn.Write(ctx, kind, data)
}

func (s *WebSocket) Close() error {
	return s.conn.CloseNow()
}
