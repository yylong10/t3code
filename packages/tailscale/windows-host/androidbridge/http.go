package androidbridge

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"time"
)

// Reuse authenticated TLS connections for consecutive requests to this node's paired host.
func newHTTPClient(dialTLS func(context.Context) (net.Conn, error)) *http.Client {
	return &http.Client{
		Transport: &http.Transport{
			DialTLSContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				return dialTLS(ctx)
			},
			MaxIdleConns:           4,
			MaxIdleConnsPerHost:    4,
			IdleConnTimeout:        30 * time.Second,
			ResponseHeaderTimeout:  6 * time.Second,
			MaxResponseHeaderBytes: 64 << 10,
		},
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}

type Response struct {
	Status    int
	Body      string
	DPoPNonce string
}

// RequestJSON carries the pairing and authentication exchange over the same
// private transport as the WebSocket. Credentials stay in their original headers.
func (n *Node) RequestJSON(method, path, body, authorization, dpop, contentType, orchestrationProtocol string) (*Response, error) {
	if method != http.MethodGet && method != http.MethodPost {
		return nil, errors.New("unsupported HTTP method")
	}
	if len(body) > maxMessageBytes {
		return nil, errors.New("request exceeds the size limit")
	}
	address, err := n.endpoint(path)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, method, address, strings.NewReader(body))
	if err != nil {
		return nil, err
	}
	if contentType != "" {
		request.Header.Set("Content-Type", contentType)
	}
	if authorization != "" {
		request.Header.Set("Authorization", authorization)
	}
	if dpop != "" {
		request.Header.Set("DPoP", dpop)
	}
	if orchestrationProtocol != "" {
		request.Header.Set("X-T3-Orchestration-Protocol", orchestrationProtocol)
	}
	response, err := n.http.Do(request)
	if err != nil {
		return nil, fmt.Errorf("tailnet HTTP request: %w", err)
	}
	defer response.Body.Close()
	data, err := io.ReadAll(io.LimitReader(response.Body, maxMessageBytes+1))
	if err != nil {
		return nil, err
	}
	if len(data) > maxMessageBytes {
		return nil, errors.New("response exceeds the size limit")
	}
	return &Response{Status: response.StatusCode, Body: string(data), DPoPNonce: response.Header.Get("DPoP-Nonce")}, nil
}
