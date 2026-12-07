//go:build darwin

package monitor

import (
	"math"
	"syscall"
)

// StatDisk reads capacity with statfs, like `df -Pk`: total = blocks, available =
// blocks available to unprivileged users, both in KiB rounded up.
func StatDisk(path string) DiskUsage {
	var st syscall.Statfs_t
	if err := syscall.Statfs(path, &st); err != nil {
		return DiskUsage{FreePercent: math.NaN()}
	}
	unit := uint64(st.Bsize)
	if unit == 0 {
		unit = uint64(st.Bsize)
	}
	total := math.Ceil(float64(st.Blocks*unit) / 1024)
	available := math.Ceil(float64(st.Bavail*unit) / 1024)
	if total <= 0 {
		return DiskUsage{FreePercent: math.NaN(), AvailableKb: &available, TotalKb: &total}
	}
	return DiskUsage{FreePercent: available / total * 100, AvailableKb: &available, TotalKb: &total}
}
