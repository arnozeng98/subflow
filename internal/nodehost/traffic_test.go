package nodehost

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

type vendorTransport func(*http.Request) (*http.Response, error)

func (f vendorTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestKiwiTrafficFields(t *testing.T) {
	body := `{"error":"0","veid":"wrong","email":"private","data_counter":"123","monthly_data_multiplier":0.5,"plan_monthly_data":500,"data_next_reset":2000000000}`
	transport := vendorTransport(func(r *http.Request) (*http.Response, error) {
		if r.Method != "POST" || r.URL.String() != "https://api.64clouds.com/v1/getServiceInfo" || r.PostFormValue("api_key") != "key&value" {
			t.Fatal("unexpected provider request")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	data, err := fetchTraffic(context.Background(), transport, "42", "key&value")
	if err != nil || data.Used != "123" || data.Multiplier != "0.5" || data.VEID != "42" {
		t.Fatal("numeric or identity mismatch", err)
	}
	b, err := json.Marshal(data)
	if err != nil || strings.Contains(string(b), "private") {
		t.Fatal("account details in report")
	}
	body = `{"error":0,"message":"secret"}`
	if _, err := fetchTraffic(context.Background(), transport, "42", "key&value"); err == nil || strings.Contains(err.Error(), "secret") {
		t.Fatal("missing counters must fail without disclosing the response")
	}
}
