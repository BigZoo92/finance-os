package alerts

import (
	"bytes"
	"encoding/json"
	"strconv"
	"strings"
)

// Detail is one ordered key/value of an alert; order is preserved in the embed fields.
type Detail struct {
	Name  string
	Value any
}

// Payload is the Discord webhook body.
type Payload struct {
	Embeds []Embed `json:"embeds"`
}

// Embed is one Discord embed.
type Embed struct {
	Title       string  `json:"title"`
	Description string  `json:"description"`
	Color       int     `json:"color"`
	Timestamp   string  `json:"timestamp,omitempty"`
	Fields      []Field `json:"fields"`
	Footer      Footer  `json:"footer"`
}

// Field is one inline embed field.
type Field struct {
	Name   string `json:"name"`
	Value  string `json:"value"`
	Inline bool   `json:"inline"`
}

// Footer names the alert source.
type Footer struct {
	Text string `json:"text"`
}

const maxFields = 25

var (
	colors = map[string]int{"critical": 0xed4245, "warning": 0xfee75c, "info": 0x57f287}
	emojis = map[string]string{"critical": "🚨", "warning": "⚠️", "info": "ℹ️"}
)

const resolvedColor = 0x57f287

// truncate cuts by characters (runes) and marks the cut with an ellipsis.
func truncate(value string, max int) string {
	runes := []rune(value)
	if len(runes) <= max {
		return value
	}
	return string(runes[:max-1]) + "…"
}

// MarshalJSON encodes like JavaScript JSON.stringify for the shapes used here: compact
// and without HTML escaping (Go escapes <, > and & by default).
func MarshalJSON(value any) (string, error) {
	var buffer bytes.Buffer
	encoder := json.NewEncoder(&buffer)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(value); err != nil {
		return "", err
	}
	return strings.TrimSuffix(buffer.String(), "\n"), nil
}

// formatFieldValue mirrors the Node formatter: null/undefined/"" are skipped, objects
// are JSON, everything else is its string form, all capped at 1024 characters.
func formatFieldValue(value any) (string, bool) {
	var text string
	switch v := value.(type) {
	case nil:
		return "", false
	case string:
		if v == "" {
			return "", false
		}
		text = v
	case bool:
		text = strconv.FormatBool(v)
	case int:
		text = strconv.Itoa(v)
	case int64:
		text = strconv.FormatInt(v, 10)
	case float64:
		text = strconv.FormatFloat(v, 'f', -1, 64)
	case json.RawMessage:
		var compact bytes.Buffer
		if err := json.Compact(&compact, v); err != nil {
			return "", false
		}
		text = compact.String()
	default:
		encoded, err := MarshalJSON(v)
		if err != nil {
			return "", false
		}
		text = encoded
	}
	return truncate(text, 1024), true
}

// BuildAlertPayload renders a triggered or resolved alert as a Discord embed.
func BuildAlertPayload(status, family, severity, summary, timestamp string, details []Detail) Payload {
	resolved := status == "resolved"
	color, known := colors[severity]
	if !known {
		color = colors["info"]
	}
	emoji, known := emojis[severity]
	if !known {
		emoji = "ℹ️"
	}
	if resolved {
		color, emoji = resolvedColor, "✅"
	}

	fields := []Field{
		{Name: "Severity", Value: severity, Inline: true},
		{Name: "Family", Value: family, Inline: true},
	}
	for _, detail := range details {
		if len(fields) >= maxFields {
			break
		}
		if value, ok := formatFieldValue(detail.Value); ok {
			fields = append(fields, Field{Name: truncate(detail.Name, 256), Value: value, Inline: true})
		}
	}

	return Payload{Embeds: []Embed{{
		Title:       truncate(emoji+" ["+strings.ToUpper(status)+"] "+family, 256),
		Description: truncate(summary, 4096),
		Color:       color,
		Timestamp:   timestamp,
		Fields:      fields,
		Footer:      Footer{Text: "finance-os"},
	}}}
}

// ProbeResult is one HTTP probe outcome, serialized in the Node key order
// (url, ok, statusCode, error) because it is embedded in alert fields.
type ProbeResult struct {
	URL        string  `json:"url"`
	OK         bool    `json:"ok"`
	StatusCode *int    `json:"statusCode"`
	Error      *string `json:"error"`
}
