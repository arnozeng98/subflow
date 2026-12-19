package nodehost

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/arnozeng98/subflow/internal/state"
)

// KiwiVM also returns account details. Only forward the billing fields.
type vendorTraffic struct {
	VEID       string      `json:"veid"`
	Error      json.Number `json:"error"`
	Total      json.Number `json:"plan_monthly_data"`
	Used       json.Number `json:"data_counter"`
	Multiplier json.Number `json:"monthly_data_multiplier"`
	Reset      json.Number `json:"data_next_reset"`
}

func fetchTraffic(ctx context.Context, transport http.RoundTripper, veid, key string) (vendorTraffic, error) {
	var data vendorTraffic
	form := url.Values{"veid": {veid}, "api_key": {key}}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.64clouds.com/v1/getServiceInfo", strings.NewReader(form.Encode()))
	if err != nil {
		return data, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	client := http.Client{Transport: transport, Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		return data, errors.New("KiwiVM request failed")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return data, fmt.Errorf("KiwiVM HTTP %d", resp.StatusCode)
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, 256*1024+1))
	if err != nil || len(b) > 256*1024 || json.Unmarshal(b, &data) != nil {
		return data, errors.New("invalid KiwiVM response")
	}
	if data.Error != "0" || data.Total == "" || data.Used == "" || data.Multiplier == "" || data.Reset == "" {
		return data, errors.New("KiwiVM did not return complete billing data")
	}
	data.VEID = veid
	return data, nil
}

func (h *host) reportTraffic(ctx context.Context, file string) error {
	if err := state.ReadJSON(h.opts.Config.UserDBPath+".central", &h.central); err != nil {
		return err
	}
	if h.central.ServerID == "" || h.central.AgentToken == "" {
		return errors.New("agent not enrolled")
	}
	if _, err := origin(h.central.URL); err != nil {
		return err
	}
	info, err := os.Lstat(file)
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 || info.Size() > 4096 {
		return errors.New("expected a private KiwiVM credential file (0400 or 0600)")
	}
	var credentials struct {
		VEID string `json:"veid"`
		Key  string `json:"api_key"`
	}
	b, err := os.ReadFile(file)
	if err != nil || json.Unmarshal(b, &credentials) != nil || credentials.VEID == "" || credentials.Key == "" {
		return errors.New("invalid KiwiVM credentials")
	}
	data, collectErr := fetchTraffic(ctx, nil, credentials.VEID, credentials.Key)
	var report any = data
	if collectErr != nil {
		report = map[string]any{"veid": credentials.VEID, "failed": true}
	}
	payload, err := json.Marshal(report)
	if err != nil {
		return errors.New("invalid KiwiVM billing fields")
	}
	var reply struct {
		OK bool `json:"ok"`
	}
	if err := h.post(ctx, "/agent/traffic", payload, &reply, false); err != nil {
		return errors.Join(collectErr, err)
	}
	if !reply.OK {
		return errors.New("traffic report not acknowledged")
	}
	return collectErr
}
