package collect

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"testing"

	"finance-os/collector/internal/fetch"
	"finance-os/collector/internal/ingest"
)

func TestCodeAndFatal(t *testing.T) {
	cases := []struct {
		err   error
		code  string
		fatal bool
	}{
		{nil, "", false},
		{fmt.Errorf("x: %w", fetch.ErrBudgetExhausted), CodeBudget, true},
		{fmt.Errorf("x: %w", fetch.ErrUnauthorized), CodeUnauthorized, true},
		{context.Canceled, CodeCanceled, true},
		{fmt.Errorf("%w: down", ErrStore), CodeStore, true},
		{&fetch.StatusError{Status: 404}, CodeNotFound, false},
		{&fetch.StatusError{Status: 410}, CodeGone, false},
		{&fetch.StatusError{Status: 503}, "http_503", false},
		{fetch.ErrBodyTooLarge, CodeTooLarge, false},
		{fmt.Errorf("%w: eof", ingest.ErrNotJSON), CodeInvalidJSON, false},
		{ErrInvalidTarget, CodeInvalid, false},
		{&url.Error{Op: "Get", URL: "https://x", Err: errors.New("dial tcp: refused")}, CodeNetwork, false},
	}
	for _, tc := range cases {
		if got := Code(tc.err); got != tc.code || Fatal(tc.err) != tc.fatal {
			t.Errorf("%v: code %q fatal %v, want %q %v", tc.err, got, Fatal(tc.err), tc.code, tc.fatal)
		}
	}
}
