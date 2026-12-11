export function formatTime(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

// "45s", "3m 5s", "1h 2m" — an elapsed time given in whole seconds.
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${total % 60}s`;
  return `${total}s`;
}

// "1.2k", "200k", "1M", "1.5M" — a token count short enough for a tight
// label. One decimal under 100 of a unit, none above, never a trailing ".0";
// a value that would round up to 1000 of a unit rolls over to the next one
// (999,999 is "1M", not "1000k").
export function formatTokenCount(n: number): string {
  const units: [number, string][] = [
    [1_000_000, "M"],
    [1_000, "k"],
  ];
  for (let i = 0; i < units.length; i++) {
    const [size, suffix] = units[i];
    if (n < size) continue;
    const value = n / size;
    const text = value < 100 ? value.toFixed(1) : value.toFixed(0);
    // Rounded up into the next unit: 999,999 -> "1000k" becomes "1M".
    if (Number(text) >= 1000 && i > 0) return formatTokenCount(units[i - 1][0]);
    return `${text.replace(/\.0$/, "")}${suffix}`;
  }
  return String(n);
}

// "3:05 PM" — a wall-clock time in the user's locale, e.g. when a limit resets.
export function formatClockTime(epochMs: number): string {
  return new Date(epochMs).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

// "820 B", "14 KB", "3.2 MB" — a file size.
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}
