import { parseJsonPayload, runPython } from "./runtime.js";
import { helperExitError } from "./runtime.js";

const HEALTH_SCRIPT = `
import json, os, re, shutil, subprocess, sys

def get_cpu():
    try:
        cpus = os.cpu_count() or 1
        load1 = os.getloadavg()[0]
        pct = min(100, max(0, round((load1 / cpus) * 100)))
        return {"load1": round(load1, 2), "cpus": cpus, "pct": pct}
    except Exception:
        return None

def get_mem():
    try:
        if sys.platform == "darwin":
            total_s = subprocess.check_output(["sysctl", "-n", "hw.memsize"], text=True, timeout=3).strip()
            total = int(total_s)
            vm = subprocess.check_output(["vm_stat"], text=True, timeout=3)
            m_page = re.search(r"page size of (\\d+) bytes", vm)
            page = int(m_page.group(1)) if m_page else 16384
            pages = {}
            for line in vm.splitlines():
                m = re.match(r"^([^:]+):\\s+(\\d+)\\.", line.strip())
                if m:
                    pages[m.group(1).strip()] = int(m.group(2))
            active = pages.get("Pages active", 0)
            wired = pages.get("Pages wired down", 0)
            compressed = pages.get("Pages occupied by compressor", 0)
            used = (active + wired + compressed) * page
            pct = min(100, max(0, round((used / total) * 100))) if total > 0 else 0
            return {
                "usedGb": round(used / (1024 ** 3), 1),
                "totalGb": round(total / (1024 ** 3), 0),
                "pct": pct,
            }
        else:
            info = {}
            with open("/proc/meminfo", "r", encoding="utf-8") as f:
                for line in f:
                    parts = line.split(":")
                    if len(parts) == 2:
                        k = parts[0].strip()
                        v = int(parts[1].strip().split()[0]) * 1024
                        info[k] = v
            total = info.get("MemTotal", 0)
            avail = info.get("MemAvailable", info.get("MemFree", 0))
            used = max(0, total - avail)
            pct = min(100, max(0, round((used / total) * 100))) if total > 0 else 0
            return {
                "usedGb": round(used / (1024 ** 3), 1),
                "totalGb": round(total / (1024 ** 3), 0),
                "pct": pct,
            }
    except Exception:
        return None

def get_swap():
    try:
        if sys.platform == "darwin":
            out = subprocess.check_output(["sysctl", "-n", "vm.swapusage"], text=True, timeout=3).strip()
            def parse_mb(label):
                m = re.search(label + r"\\s*=\\s*([\\d.]+)([KMGTP]?)", out, re.I)
                if not m:
                    return 0.0
                val = float(m.group(1))
                unit = (m.group(2) or "M").upper()
                mult = {"K": 1 / 1048576.0, "M": 1 / 1024.0, "G": 1.0, "T": 1024.0}.get(unit, 1 / 1024.0)
                return val * mult
            total_gb = parse_mb("total")
            used_gb = parse_mb("used")
            if total_gb <= 0:
                return None
            pct = min(100, max(0, round((used_gb / total_gb) * 100)))
            return {"usedGb": round(used_gb, 1), "totalGb": round(total_gb, 1), "pct": pct}
        else:
            info = {}
            with open("/proc/meminfo", "r", encoding="utf-8") as f:
                for line in f:
                    if line.startswith(("SwapTotal:", "SwapFree:")):
                        parts = line.split(":")
                        info[parts[0].strip()] = int(parts[1].strip().split()[0]) * 1024
            total = info.get("SwapTotal", 0)
            if total <= 0:
                return None
            used = max(0, total - info.get("SwapFree", 0))
            pct = min(100, max(0, round((used / total) * 100)))
            return {"usedGb": round(used / (1024 ** 3), 1), "totalGb": round(total / (1024 ** 3), 1), "pct": pct}
    except Exception:
        return None

def get_disk():
    try:
        du = shutil.disk_usage(os.path.expanduser("~"))
        if du.total <= 0:
            return None
        pct = min(100, max(0, round((du.used / du.total) * 100)))
        return {
            "usedGb": round(du.used / (1024 ** 3), 0),
            "totalGb": round(du.total / (1024 ** 3), 0),
            "freeGb": round(du.free / (1024 ** 3), 0),
            "pct": pct,
        }
    except Exception:
        return None

def tailscale_bins():
    bins = []
    found = shutil.which("tailscale")
    if found:
        bins.append(found)
    if sys.platform == "darwin":
        app_bin = "/Applications/Tailscale.app/Contents/MacOS/Tailscale"
        if os.path.isfile(app_bin):
            bins.append(app_bin)
    return bins

def get_tailscale(include_ip):
    bins = tailscale_bins()
    if not include_ip:
        # Identities hidden: probe connectivity only. 'tailscale status' exits 0
        # when the node is up; its output (peers, addresses) is discarded unread,
        # and no interface address is looked up.
        for b in bins:
            try:
                r = subprocess.run([b, "status"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=2)
                if r.returncode == 0:
                    return {"connected": True, "ip": None}
            except Exception:
                pass
        return None
    for b in bins:
        try:
            r = subprocess.run([b, "ip", "-4"], capture_output=True, text=True, timeout=2)
            if r.returncode == 0:
                ip = (r.stdout.strip().splitlines() or [""])[0].strip()
                if re.fullmatch(r"\\d+\\.\\d+\\.\\d+\\.\\d+", ip):
                    return {"connected": True, "ip": ip}
        except Exception:
            pass
    # Fallback: detect utun Tailscale CGNAT address (100.64.0.0/10) via ifconfig
    try:
        r = subprocess.run(["ifconfig"], capture_output=True, text=True, timeout=2)
        if r.returncode == 0:
            for m in re.finditer(r"inet\\s+(100\\.(?:6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\.\\d+\\.\\d+)", r.stdout):
                return {"connected": True, "ip": m.group(1)}
    except Exception:
        pass
    return None

include_ip = len(sys.argv) > 1 and sys.argv[1] == "1"

print(json.dumps({
    "ok": True,
    "cpu": get_cpu(),
    "mem": get_mem(),
    "swap": get_swap(),
    "disk": get_disk(),
    "tailscale": get_tailscale(include_ip),
}))
`;

export async function fetchMachineHealth({ exec, machine, includeIp = false }) {
  const res = await runPython(exec, machine, HEALTH_SCRIPT, [includeIp ? "1" : "0"], 10000);
  if (res.code !== 0) throw helperExitError(res, "Machine health");
  const payload = parseJsonPayload(res.stdout, "machine health");
  return {
    machine: machine || null,
    fetchedAt: Date.now(),
    cpu: payload.cpu || null,
    mem: payload.mem || null,
    swap: payload.swap || null,
    disk: payload.disk || null,
    tailscale: payload.tailscale
      ? { connected: payload.tailscale.connected === true, ip: includeIp && typeof payload.tailscale.ip === "string" ? payload.tailscale.ip : null }
      : null,
  };
}
