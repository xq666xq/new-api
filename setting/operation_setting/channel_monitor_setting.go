package operation_setting

import (
	"time"

	"github.com/QuantumNous/new-api/setting/config"
)

// ChannelMonitorSetting controls whether scheduled channel probes and their
// managed-policy follow-up are allowed to run. Disabling it pauses new work but
// intentionally preserves per-channel configs, probe history, and managed state.
//
// Curfew is the default daily quiet window for periodic probes. Channels can
// override or disable it independently. It only gates probing, not
// status queries or persisted data. CurfewStart/CurfewEnd are local-time
// "HH:MM" strings; a window whose start is later than its end wraps past
// midnight (e.g. 23:00 → 07:00).
//
// ProbeTimeoutSeconds bounds how long a single model probe may run. It is
// independent of the relay RELAY_TIMEOUT so tightening probe health checks never
// shortens real forwarding: a probe that exceeds it is cancelled and recorded as
// a failure, instead of occupying one bounded-concurrency worker for minutes.
// ProbeConcurrency bounds how many channel/model probes one monitor task may run
// at once. Zero means every due probe in the task starts concurrently, keeping
// the task duration close to one probe timeout. See the getters below for
// clamped runtime values.
type ChannelMonitorSetting struct {
	Enabled             bool   `json:"enabled"`
	CurfewEnabled       bool   `json:"curfew_enabled"`
	CurfewStart         string `json:"curfew_start"`
	CurfewEnd           string `json:"curfew_end"`
	ProbeTimeoutSeconds int    `json:"probe_timeout_seconds"`
	ProbeConcurrency    int    `json:"probe_concurrency"`
}

// Probe timeout bounds. The default keeps a probe from hanging indefinitely while
// still allowing a slow-but-alive upstream to answer; the floor prevents a
// too-aggressive value from failing healthy channels, and the ceiling caps how
// long one probe can occupy a batch worker.
const (
	MonitorProbeTimeoutDefaultSeconds = 60
	MonitorProbeTimeoutMinSeconds     = 5
	MonitorProbeTimeoutMaxSeconds     = 600
	MonitorProbeConcurrencyDefault    = 0
	MonitorProbeConcurrencyMin        = 1
	MonitorProbeConcurrencyMax        = 128
)

// Monitoring defaults to enabled so upgrades preserve the behavior of existing
// installations that already have monitored channels configured. Curfew is off
// by default so nothing is silently paused on upgrade.
var channelMonitorSetting = ChannelMonitorSetting{
	Enabled:             true,
	CurfewEnabled:       false,
	CurfewStart:         "23:00",
	CurfewEnd:           "07:00",
	ProbeTimeoutSeconds: MonitorProbeTimeoutDefaultSeconds,
	ProbeConcurrency:    MonitorProbeConcurrencyDefault,
}

func init() {
	config.GlobalConfig.Register("channel_monitor_setting", &channelMonitorSetting)
}

func GetChannelMonitorSetting() *ChannelMonitorSetting {
	return &channelMonitorSetting
}

func IsChannelMonitorEnabled() bool {
	return channelMonitorSetting.Enabled
}

// GetChannelMonitorProbeTimeout returns the per-probe timeout, clamped to a safe
// range. A zero/unset value (e.g. an install upgraded before this field existed)
// falls back to the default rather than "no timeout", so an old config still gets
// bounded probes; out-of-range values are clamped to the floor/ceiling.
func GetChannelMonitorProbeTimeout() time.Duration {
	seconds := channelMonitorSetting.ProbeTimeoutSeconds
	if seconds <= 0 {
		seconds = MonitorProbeTimeoutDefaultSeconds
	}
	if seconds < MonitorProbeTimeoutMinSeconds {
		seconds = MonitorProbeTimeoutMinSeconds
	}
	if seconds > MonitorProbeTimeoutMaxSeconds {
		seconds = MonitorProbeTimeoutMaxSeconds
	}
	return time.Duration(seconds) * time.Second
}

// GetChannelMonitorProbeConcurrency returns the bounded number of channel/model
// probes that one scheduled monitor task may execute simultaneously. Zero means
// all due probes start concurrently; it is also the default for installations
// that do not have this setting yet.
func GetChannelMonitorProbeConcurrency() int {
	concurrency := channelMonitorSetting.ProbeConcurrency
	if concurrency < 0 {
		concurrency = MonitorProbeConcurrencyDefault
	}
	if concurrency == 0 {
		return 0
	}
	if concurrency < MonitorProbeConcurrencyMin {
		concurrency = MonitorProbeConcurrencyMin
	}
	if concurrency > MonitorProbeConcurrencyMax {
		concurrency = MonitorProbeConcurrencyMax
	}
	return concurrency
}

// parseCurfewMinutes parses an "HH:MM" 24-hour string into minutes-of-day
// [0,1440). It returns ok=false for any malformed input so a bad setting simply
// disables the curfew rather than pausing probes indefinitely.
func parseCurfewMinutes(value string) (int, bool) {
	t, err := time.Parse("15:04", value)
	if err != nil {
		return 0, false
	}
	return t.Hour()*60 + t.Minute(), true
}

func ValidCurfewTime(value string) bool {
	_, ok := parseCurfewMinutes(value)
	return len(value) == len("15:04") && ok
}

// IsChannelMonitorCurfewActive reports the global default, including for
// notifications at the start and end of the global window.
func IsChannelMonitorCurfewActive(now time.Time) bool {
	return channelMonitorSetting.CurfewEnabled && InCurfewWindow(now, channelMonitorSetting.CurfewStart, channelMonitorSetting.CurfewEnd)
}

// InCurfewWindow uses local clock time, inclusive start and exclusive end.
func InCurfewWindow(now time.Time, startTime, endTime string) bool {
	start, okStart := parseCurfewMinutes(startTime)
	end, okEnd := parseCurfewMinutes(endTime)
	if !okStart || !okEnd || start == end {
		return false
	}
	current := now.Hour()*60 + now.Minute()
	if start < end {
		return current >= start && current < end
	}
	// Window wraps past midnight, e.g. 23:00 → 07:00.
	return current >= start || current < end
}
