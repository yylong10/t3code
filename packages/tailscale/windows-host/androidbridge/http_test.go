package androidbridge

import (
	"context"
	"crypto/tls"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestRequestJSONReusesPairedTLSConnection(t *testing.T) {
	var dials atomic.Int32
	server := httptest.NewTLSServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if request.Header.Get("X-T3-Orchestration-Protocol") != "2" {
			t.Error("missing protocol header")
		}
		if request.URL.Path == "/redirect" {
			http.Redirect(writer, request, "https://other.invalid", http.StatusTemporaryRedirect)
			return
		}
		_, _ = writer.Write([]byte("{}"))
	}))
	defer server.Close()
	host := strings.TrimPrefix(server.URL, "https://")
	dialer := &tls.Dialer{Config: server.Client().Transport.(*http.Transport).TLSClientConfig.Clone()}
	node := &Node{host: host, http: newHTTPClient(func(ctx context.Context) (net.Conn, error) {
		dials.Add(1)
		return dialer.DialContext(ctx, "tcp", host)
	})}
	defer node.http.CloseIdleConnections()
	for _, path := range []string{"/history", "/snapshot", "/redirect"} {
		response, err := node.RequestJSON("GET", path, "", "", "", "", "2")
		if err != nil {
			t.Fatal(err)
		}
		if path == "/redirect" && response.Status != http.StatusTemporaryRedirect {
			t.Fatalf("unexpected redirect status: %d", response.Status)
		}
	}
	if got := dials.Load(); got != 1 {
		t.Fatalf("expected one TLS connection for three requests, got %d", got)
	}
}
