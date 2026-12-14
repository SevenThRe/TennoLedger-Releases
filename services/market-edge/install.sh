#!/usr/bin/env bash
# ==============================================================================
# TennoLedger Market Edge — One-Liner Full-Auto Installer & Manager
#
# Quick Install (Global / GitHub):
#   curl -fsSL https://raw.githubusercontent.com/SevenThRe/TennoLedger-Releases/main/services/market-edge/install.sh | sudo bash
#
# Quick Install (Mainland China Mirror / GitLab):
#   curl -fsSL https://gitlab.com/SevenThRe/TennoLedger-Releases/-/raw/main/services/market-edge/install.sh | sudo bash
#
# Non-Interactive Examples:
#   curl -fsSL .../install.sh | sudo bash -s -- --domain market.example.com --yes
#   curl -fsSL .../install.sh | sudo bash -s -- --local --mode systemd --yes
# ==============================================================================
set -euo pipefail

APP_NAME="tennoledger-market-edge"
INSTALL_DIR="/opt/tennoledger-market-edge"
DATA_DIR="/var/lib/tennoledger-market-edge"
CLI_BIN="/usr/local/bin/tl-market-edge"
GHCR_IMAGE="ghcr.io/seventhre/tennoledger-market-edge:latest"
GITHUB_RAW_BASE="https://raw.githubusercontent.com/SevenThRe/TennoLedger-Releases/main/services/market-edge"
GITLAB_RAW_BASE="https://gitlab.com/SevenThRe/TennoLedger-Releases/-/raw/main/services/market-edge"
NODE_VERSION="v24.24.0"

MODE=""
EXPLICIT_MODE="0"
PREFER_CN_MIRROR="0"
DOMAIN=""
PUBLIC_IP=""
FORCE_LOCAL="0"
PORT="8791"
POLL_INTERVAL_MS="600"
ENABLE_POLLER="true"
PRIVATE_READ="false"
EXPLICIT_PRIVATE_READ="0"
CUSTOM_KEY=""
NON_INTERACTIVE="0"
DRY_RUN="0"
ACTION="install"

if [ -t 1 ]; then
  C_RESET='\033[0m'
  C_BOLD='\033[1m'
  C_CYAN='\033[36m'
  C_GREEN='\033[32m'
  C_YELLOW='\033[33m'
  C_RED='\033[31m'
else
  C_RESET=''
  C_BOLD=''
  C_CYAN=''
  C_GREEN=''
  C_YELLOW=''
  C_RED=''
fi

info()  { printf "${C_CYAN}[INFO]${C_RESET} %s\n" "$*"; }
ok()    { printf "${C_GREEN}[ OK ]${C_RESET} %s\n" "$*"; }
warn()  { printf "${C_YELLOW}[WARN]${C_RESET} %s\n" "$*" >&2; }
die()   { printf "${C_RED}[ERR ]${C_RESET} %s\n" "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
TennoLedger Market Edge — Full-Auto Installer

Usage:
  install.sh [options] [command]

Commands:
  install            Install or reconfigure Market Edge (default)
  status             Show service health, boot auto-start state, and PQC fingerprint
  pairing            Print the one-click client Pairing Code (tlpair1_...)
  key                Print the active 256-bit client access/contribute key
  logs               Tail live service logs
  update             Pull latest image/code and restart cleanly
  restart            Restart the running service
  uninstall          Stop service and remove containers/systemd unit (keeps data unless --purge)

Options:
  --domain <fqdn>    Auto-provision HTTPS via Caddy (Let's Encrypt) for this domain
  --ip <ip|auto>     Domainless mode: direct TLS 1.3 on bare IP + dedicated pinned CA & pairing code
  --local            Localhost-only bind (127.0.0.1:<port>) without public exposure
  --port <1-65535>   Listen port (default: 8791; in --ip mode, clients connect to https://<ip>:<port>)
  --mode <engine>    Deployment engine: docker (default) or systemd (zero-Docker native Node 24)
  --cn               Prefer mainland China mirrors (GitLab + Alibaba npmmirror) immediately
  --key <tlk_...>    Use a pre-generated 32+ char key (auto-generated via CSPRNG if omitted)
  --private-read     Also require key authentication for reading snapshots/deltas
  --public-read      Allow unauthenticated reading of snapshots/deltas (resets private read)
  --no-poller        Disable background WFM adaptive poller
  --yes, -y          Non-interactive mode (accept safe defaults)
  --dry-run          Validate environment and print planned actions without modifying host
  --purge            With uninstall: also delete /var/lib/tennoledger-market-edge & Docker volume
  --help, -h         Show this help message
EOF
}

PURGE_DATA="0"

parse_args() {
  while [ $# -gt 0 ]; do
    case "$1" in
      install|status|pairing|key|logs|update|restart|uninstall)
        ACTION="$1"
        shift
        ;;
      --domain)
        [ $# -ge 2 ] || die "--domain requires a hostname value"
        DOMAIN="$2"
        shift 2
        ;;
      --domain=*)
        DOMAIN="${1#*=}"
        shift
        ;;
      --ip)
        [ $# -ge 2 ] || die "--ip requires an IPv4/IPv6 address or 'auto'"
        PUBLIC_IP="$2"
        shift 2
        ;;
      --ip=*)
        PUBLIC_IP="${1#*=}"
        shift
        ;;
      --local)
        DOMAIN=""
        PUBLIC_IP=""
        FORCE_LOCAL="1"
        shift
        ;;
      --port)
        [ $# -ge 2 ] || die "--port requires a port number"
        PORT="$2"
        shift 2
        ;;
      --port=*)
        PORT="${1#*=}"
        shift
        ;;
      --mode)
        [ $# -ge 2 ] || die "--mode requires 'docker' or 'systemd'"
        MODE="$2"
        EXPLICIT_MODE="1"
        shift 2
        ;;
      --mode=*)
        MODE="${1#*=}"
        EXPLICIT_MODE="1"
        shift
        ;;
      --cn)
        PREFER_CN_MIRROR="1"
        shift
        ;;
      --key)
        [ $# -ge 2 ] || die "--key requires a 32+ character key value"
        CUSTOM_KEY="$2"
        shift 2
        ;;
      --key=*)
        CUSTOM_KEY="${1#*=}"
        shift
        ;;
      --private-read)
        PRIVATE_READ="true"
        EXPLICIT_PRIVATE_READ="1"
        shift
        ;;
      --public-read)
        PRIVATE_READ="false"
        EXPLICIT_PRIVATE_READ="1"
        shift
        ;;
      --no-poller)
        ENABLE_POLLER="false"
        shift
        ;;
      --yes|-y|--non-interactive)
        NON_INTERACTIVE="1"
        shift
        ;;
      --dry-run)
        DRY_RUN="1"
        NON_INTERACTIVE="1"
        shift
        ;;
      --purge)
        PURGE_DATA="1"
        shift
        ;;
      --help|-h)
        usage
        exit 0
        ;;
      *)
        die "Unknown argument: $1 (run with --help for usage)"
        ;;
    esac
  done
}

is_valid_ipv4() {
  TL_IP="$1" awk 'BEGIN {
    ip = ENVIRON["TL_IP"]
    if (ip !~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/) exit 1
    if (split(ip, o, ".") != 4) exit 1
    for (i = 1; i <= 4; i++) {
      if (length(o[i]) < 1 || length(o[i]) > 3) exit 1
      if (length(o[i]) > 1 && substr(o[i], 1, 1) == "0") exit 1
      if (o[i] + 0 < 0 || o[i] + 0 > 255) exit 1
    }
    exit 0
  }'
}

canonical_ipv6() {
  TL_IP="$1" awk '
  function valid_ipv4(v,    o, i) {
    if (v !~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/) return 0
    if (split(v, o, ".") != 4) return 0
    for (i = 1; i <= 4; i++) {
      if (length(o[i]) < 1 || length(o[i]) > 3) return 0
      if (length(o[i]) > 1 && substr(o[i], 1, 1) == "0") return 0
      if (o[i] + 0 < 0 || o[i] + 0 > 255) return 0
    }
    return 1
  }
  function push_part(part, allow_v4, arr,    segs, n, i, g, o, c) {
    if (part == "") return 0
    if (substr(part, 1, 1) == ":" || substr(part, length(part), 1) == ":") return -1
    n = split(part, segs, ":")
    c = 0
    for (i = 1; i <= n; i++) {
      g = segs[i]
      if (g == "") return -1
      if (index(g, ".") > 0) {
        if (!allow_v4 || i != n) return -1
        if (!valid_ipv4(g)) return -1
        split(g, o, ".")
        arr[++c] = sprintf("%X", (o[1] + 0) * 256 + (o[2] + 0))
        arr[++c] = sprintf("%X", (o[3] + 0) * 256 + (o[4] + 0))
      } else {
        if (g !~ /^[0-9a-fA-F]+$/ || length(g) < 1 || length(g) > 4) return -1
        sub(/^0+/, "", g)
        if (g == "") g = "0"
        arr[++c] = toupper(g)
      }
    }
    return c
  }
  BEGIN {
    ip = ENVIRON["TL_IP"]
    if (index(ip, ":") == 0) exit 1
    if (index(ip, ":::") > 0) exit 1
    dc = index(ip, "::")
    if (dc > 0) {
      left_str = substr(ip, 1, dc - 1)
      right_str = substr(ip, dc + 2)
      if (index(right_str, "::") > 0) exit 1
      lc = push_part(left_str, (right_str == ""), left_arr)
      rc = push_part(right_str, 1, right_arr)
      if (lc < 0 || rc < 0) exit 1
      if (lc + rc >= 8) exit 1
      zeros = 8 - lc - rc
      idx = 0
      for (i = 1; i <= lc; i++) out[++idx] = left_arr[i]
      for (i = 1; i <= zeros; i++) out[++idx] = "0"
      for (i = 1; i <= rc; i++) out[++idx] = right_arr[i]
    } else {
      lc = push_part(ip, 1, out)
      if (lc != 8) exit 1
    }
    res = out[1]
    for (i = 2; i <= 8; i++) res = res ":" out[i]
    printf "%s", res
    exit 0
  }'
}

is_valid_ipv6() {
  canonical_ipv6 "$1" >/dev/null 2>&1
}

canonical_ip() {
  if is_valid_ipv4 "$1"; then
    printf '%s' "$1"
    return 0
  fi
  canonical_ipv6 "$1"
}

has_line_break() {
  case "$1" in
    *$'\n'*|*$'\r'*) return 0 ;;
    *) return 1 ;;
  esac
}

validate_inputs() {
  if has_line_break "$PORT" || ! printf '%s' "$PORT" | grep -Eq '^[0-9]+$' || [ "$PORT" -lt 1 ] || [ "$PORT" -gt 65535 ]; then
    die "Invalid --port '$PORT': must be an integer between 1 and 65535"
  fi
  if [ -n "$DOMAIN" ]; then
    if has_line_break "$DOMAIN"; then
      die "Invalid --domain: must not contain line breaks"
    fi
    DOMAIN="$(printf '%s' "$DOMAIN" | tr '[:upper:]' '[:lower:]' | sed 's|^https\?://||; s|/.*$||')"
    if has_line_break "$DOMAIN" || ! printf '%s' "$DOMAIN" | grep -Eq '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'; then
      die "Invalid --domain '$DOMAIN': must be a valid FQDN (e.g. market.example.com)"
    fi
  fi
  if [ -n "$DOMAIN" ] && [ -n "$PUBLIC_IP" ]; then
    die "Specify either --domain or --ip, not both"
  fi
  if [ -n "$PUBLIC_IP" ] && [ "$PUBLIC_IP" != "auto" ]; then
    if has_line_break "$PUBLIC_IP"; then
      die "Invalid --ip: must not contain line breaks"
    fi
    PUBLIC_IP="$(printf '%s' "$PUBLIC_IP" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//; s/^\[//; s/\]$//')"
    if ! is_valid_ipv4 "$PUBLIC_IP" && ! is_valid_ipv6 "$PUBLIC_IP"; then
      die "Invalid --ip '$PUBLIC_IP': must be a valid IPv4/IPv6 address or 'auto'"
    fi
  fi
  if [ -n "$MODE" ] && [ "$MODE" != "docker" ] && [ "$MODE" != "systemd" ]; then
    die "Invalid --mode '$MODE': must be 'docker' or 'systemd'"
  fi
  if [ -n "$CUSTOM_KEY" ]; then
    if has_line_break "$CUSTOM_KEY" || [ "${#CUSTOM_KEY}" -lt 32 ] || [ "${#CUSTOM_KEY}" -gt 512 ] || ! printf '%s' "$CUSTOM_KEY" | LC_ALL=C grep -Eq '^[!-~]+$'; then
      die "Invalid --key: must be 32-512 visible ASCII characters (no spaces)"
    fi
  fi
}

require_root() {
  if [ "$DRY_RUN" = "1" ]; then
    return 0
  fi
  if [ "$(id -u)" -ne 0 ]; then
    die "Please run as root (e.g. curl -fsSL ... | sudo bash)"
  fi
}

has_tty() {
  [ "$NON_INTERACTIVE" != "1" ] && [ -r /dev/tty ] && [ -w /dev/tty ]
}

prompt_line() {
  local prompt_text="$1"
  local default_val="${2:-}"
  local reply=""
  if has_tty; then
    if [ -n "$default_val" ]; then
      printf "${C_BOLD}%s${C_RESET} [%s]: " "$prompt_text" "$default_val" > /dev/tty
    else
      printf "${C_BOLD}%s${C_RESET}: " "$prompt_text" > /dev/tty
    fi
    IFS= read -r reply < /dev/tty || reply=""
  fi
  if [ -z "$reply" ]; then
    printf '%s' "$default_val"
  else
    printf '%s' "$reply"
  fi
}

prompt_yes_no() {
  local prompt_text="$1"
  local default_ans="${2:-y}"
  local hint="Y/n"
  [ "$default_ans" = "n" ] && hint="y/N"
  if has_tty; then
    printf "${C_BOLD}%s${C_RESET} [%s]: " "$prompt_text" "$hint" > /dev/tty
    local reply=""
    IFS= read -r reply < /dev/tty || reply=""
    reply="$(printf '%s' "$reply" | tr '[:upper:]' '[:lower:]')"
    case "$reply" in
      y|yes) return 0 ;;
      n|no)  return 1 ;;
    esac
  fi
  [ "$default_ans" = "y" ]
}

generate_tlk_key() {
  local raw=""
  if command -v openssl >/dev/null 2>&1; then
    raw="$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\r\n')"
  else
    raw="$(head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\r\n')"
  fi
  [ "${#raw}" -ge 42 ] || die "CSPRNG failed to generate 256-bit key"
  printf 'tlk_%s' "$raw"
}

fetch_with_mirror() {
  local rel_path="$1"
  local out_file="$2"
  if [ "$PREFER_CN_MIRROR" != "1" ]; then
    if curl -fsSL --connect-timeout 4 --max-time 20 "${GITHUB_RAW_BASE}/${rel_path}" -o "$out_file" 2>/dev/null; then
      return 0
    fi
    PREFER_CN_MIRROR="1"
    info "GitHub raw unreachable; switching to GitLab mirror & China CDN..."
  fi
  curl -fsSL --connect-timeout 10 --max-time 45 "${GITLAB_RAW_BASE}/${rel_path}" -o "$out_file"
}

detect_arch() {
  local arch
  arch="$(uname -m)"
  case "$arch" in
    x86_64|amd64)  printf 'x64' ;;
    aarch64|arm64) printf 'arm64' ;;
    *) die "Unsupported CPU architecture: $arch (supported: x86_64, arm64)" ;;
  esac
}

ensure_curl_and_ca() {
  if command -v curl >/dev/null 2>&1; then
    return 0
  fi
  info "Installing curl & CA certificates..."
  if command -v apt-get >/dev/null 2>&1; then
    DEBIAN_FRONTEND=noninteractive apt-get update -qq
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl ca-certificates openssl tar xz-utils
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y -q curl ca-certificates openssl tar xz
  elif command -v yum >/dev/null 2>&1; then
    yum install -y -q curl ca-certificates openssl tar xz
  elif command -v apk >/dev/null 2>&1; then
    apk add --no-cache curl ca-certificates openssl tar xz
  else
    die "curl is required; please install curl first."
  fi
}

detect_server_ip() {
  local detected=""
  for url in "https://4.ipw.cn" "https://checkip.amazonaws.com" "https://api.ipify.org" "https://ifconfig.me/ip" "http://100.100.100.200/latest/meta-data/eipv4"; do
    detected="$(curl -4 -fsSL --connect-timeout 3 --max-time 5 "$url" 2>/dev/null | tr -d ' \r\n' || true)"
    if is_valid_ipv4 "$detected"; then
      printf '%s' "$detected"
      return 0
    fi
  done
  if command -v hostname >/dev/null 2>&1; then
    detected="$(hostname -I 2>/dev/null | awk '{print $1}' | tr -d ' \r\n' || true)"
    if is_valid_ipv4 "$detected"; then
      printf '%s' "$detected"
      return 0
    fi
  fi
  printf ''
}

san_has_ip() {
  local cert_file="$1"
  local target_ip="$2"
  local target_canon
  target_canon="$(canonical_ip "$target_ip" 2>/dev/null || true)"
  [ -n "$target_canon" ] || return 1
  local san_text
  san_text="$(openssl x509 -in "$cert_file" -noout -ext subjectAltName 2>/dev/null || true)"
  [ -n "$san_text" ] || return 1
  local flat_tokens
  flat_tokens="$(printf '%s' "$san_text" | tr '\r\n' ',,')"
  local IFS=','
  local token
  for token in $flat_tokens; do
    token="$(printf '%s' "$token" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')"
    case "$token" in
      "IP Address:"*)
        local cand="${token#IP Address:}"
        cand="$(printf '%s' "$cand" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')"
        local cand_canon
        cand_canon="$(canonical_ip "$cand" 2>/dev/null || true)"
        if [ -n "$cand_canon" ] && [ "$cand_canon" = "$target_canon" ]; then
          return 0
        fi
        ;;
    esac
  done
  return 1
}

generate_ip_tls_certs() {
  local target_ip="$1"
  local tls_dir="${INSTALL_DIR}/tls"
  mkdir -p "$tls_dir"
  chmod 700 "$INSTALL_DIR"
  chmod 755 "$tls_dir"

  if [ -f "${tls_dir}/ca.crt" ] && [ -f "${tls_dir}/server.crt" ] && [ -f "${tls_dir}/server.key" ]; then
    if san_has_ip "${tls_dir}/server.crt" "$target_ip" && san_has_ip "${tls_dir}/server.crt" "127.0.0.1"; then
      case "$target_ip" in
        *:*)
          if san_has_ip "${tls_dir}/server.crt" "::1"; then
            chmod 600 "${tls_dir}/ca.key" 2>/dev/null || true
            chmod 644 "${tls_dir}/ca.crt" "${tls_dir}/server.crt" "${tls_dir}/server.key"
            return 0
          fi
          ;;
        *)
          chmod 600 "${tls_dir}/ca.key" 2>/dev/null || true
          chmod 644 "${tls_dir}/ca.crt" "${tls_dir}/server.crt" "${tls_dir}/server.key"
          return 0
          ;;
      esac
    fi
  fi

  info "Generating dedicated 10-year ECDSA P-256 TLS 1.3 Root CA & IP certificate for ${target_ip}..."
  local old_umask
  old_umask="$(umask)"
  umask 077
  openssl ecparam -name prime256v1 -genkey -noout -out "${tls_dir}/ca.key"
  openssl req -new -x509 -sha256 -key "${tls_dir}/ca.key" -out "${tls_dir}/ca.crt" -days 3650 \
    -subj "/CN=TennoLedger Market Edge Dedicated Root CA" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" >/dev/null 2>&1

  openssl ecparam -name prime256v1 -genkey -noout -out "${tls_dir}/server.key"
  openssl req -new -key "${tls_dir}/server.key" -out "${tls_dir}/server.csr" \
    -subj "/CN=${target_ip}" >/dev/null 2>&1

  local san_value="IP:${target_ip},IP:127.0.0.1"
  case "$target_ip" in
    *:*) san_value="IP:${target_ip},IP:::1,IP:127.0.0.1" ;;
  esac
  cat > "${tls_dir}/ext.cnf" <<EOF
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=serverAuth
subjectAltName=${san_value}
EOF

  openssl x509 -req -sha256 -in "${tls_dir}/server.csr" \
    -CA "${tls_dir}/ca.crt" -CAkey "${tls_dir}/ca.key" -CAcreateserial \
    -out "${tls_dir}/server.crt" -days 3650 -extfile "${tls_dir}/ext.cnf" >/dev/null 2>&1

  rm -f "${tls_dir}/server.csr" "${tls_dir}/ext.cnf" "${tls_dir}/ca.srl"
  umask "$old_umask"
  chmod 755 "$tls_dir"
  chmod 600 "${tls_dir}/ca.key"
  # Parent /opt/tennoledger-market-edge is 0700 root:root; 0755 dir + 0644 on server.key lets rootless Docker USER app read :ro mount safely
  chmod 644 "${tls_dir}/ca.crt" "${tls_dir}/server.crt" "${tls_dir}/server.key"
}

json_escape_string() {
  TL_RAW="$1" awk 'BEGIN {
    s = ENVIRON["TL_RAW"]
    gsub(/\\/, "\\\\", s)
    gsub(/"/, "\\\"", s)
    gsub(/\010/, "\\b", s)
    gsub(/\014/, "\\f", s)
    gsub(/\t/, "\\t", s)
    gsub(/\r/, "\\r", s)
    gsub(/\n/, "\\n", s)
    printf "\"%s\"", s
  }'
}

build_pairing_code() {
  local url="$1"
  local auth_key="$2"
  local ca_crt_path="${3:-}"
  local ca_b64=""
  if [ -n "$ca_crt_path" ] && [ -f "$ca_crt_path" ]; then
    ca_b64="$(openssl x509 -in "$ca_crt_path" -outform DER | base64 | tr -d '\r\n')"
  fi
  local json_payload=""
  local node_bin=""
  if command -v node >/dev/null 2>&1; then
    node_bin="$(command -v node)"
  elif [ -x "${INSTALL_DIR}/runtime/bin/node" ]; then
    node_bin="${INSTALL_DIR}/runtime/bin/node"
  fi
  if command -v jq >/dev/null 2>&1; then
    if [ -n "$ca_b64" ]; then
      json_payload="$(jq -cn --arg u "$url" --arg k "$auth_key" --arg ca "$ca_b64" '{v:1,u:$u,k:$k,ca:$ca}')"
    else
      json_payload="$(jq -cn --arg u "$url" --arg k "$auth_key" '{v:1,u:$u,k:$k}')"
    fi
  elif [ -n "$node_bin" ]; then
    json_payload="$("$node_bin" -e 'const [u,k,ca]=process.argv.slice(1);const o={v:1,u,k};if(ca)o.ca=ca;process.stdout.write(JSON.stringify(o));' "$url" "$auth_key" "$ca_b64")"
  elif command -v python3 >/dev/null 2>&1; then
    json_payload="$(python3 -c 'import json,sys; o={"v":1,"u":sys.argv[1],"k":sys.argv[2]}; sys.argv[3] and o.update({"ca":sys.argv[3]}); print(json.dumps(o,separators=(",",":")),end="")' "$url" "$auth_key" "$ca_b64")"
  else
    local u_json k_json ca_json
    u_json="$(json_escape_string "$url")"
    k_json="$(json_escape_string "$auth_key")"
    if [ -n "$ca_b64" ]; then
      ca_json="$(json_escape_string "$ca_b64")"
      json_payload="{\"v\":1,\"u\":${u_json},\"k\":${k_json},\"ca\":${ca_json}}"
    else
      json_payload="{\"v\":1,\"u\":${u_json},\"k\":${k_json}}"
    fi
  fi
  local b64url
  b64url="$(printf '%s' "$json_payload" | base64 | tr -d '\r\n' | tr '+/' '-_' | tr -d '=')"
  printf 'tlpair1_%s' "$b64url"
}

install_docker_if_needed() {
  if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
    systemctl enable --now docker >/dev/null 2>&1 || true
    if docker info >/dev/null 2>&1; then
      return 0
    fi
  fi

  info "Docker Engine / Compose plugin not detected; installing automatically..."
  local tmp_docker
  tmp_docker="$(mktemp)"
  if curl -fsSL --connect-timeout 6 https://get.docker.com -o "$tmp_docker" 2>/dev/null; then
    if [ "$PREFER_CN_MIRROR" = "1" ]; then
      sh "$tmp_docker" --mirror Aliyun || sh "$tmp_docker" || { rm -f "$tmp_docker"; return 1; }
    elif ! sh "$tmp_docker"; then
      warn "Standard Docker repo slow/failed; retrying with Aliyun mirror..."
      sh "$tmp_docker" --mirror Aliyun || { rm -f "$tmp_docker"; return 1; }
    fi
  else
    rm -f "$tmp_docker"
    return 1
  fi
  rm -f "$tmp_docker"
  systemctl enable --now docker >/dev/null 2>&1 || true
  docker compose version >/dev/null 2>&1 || return 1
}

interactive_wizard() {
  if ! has_tty; then
    [ -n "$MODE" ] || MODE="docker"
    return 0
  fi

  printf "\n${C_BOLD}${C_CYAN}╭──────────────────────────────────────────────────────────────╮${C_RESET}\n" > /dev/tty
  printf "${C_BOLD}${C_CYAN}│   TennoLedger Market Edge — One-Click Self-Hosted Deployer   │${C_RESET}\n" > /dev/tty
  printf "${C_BOLD}${C_CYAN}│   NIST Post-Quantum (ML-KEM-768 + ML-DSA-65) · Zero-Trust    │${C_RESET}\n" > /dev/tty
  printf "${C_BOLD}${C_CYAN}╰──────────────────────────────────────────────────────────────╯${C_RESET}\n\n" > /dev/tty

  if [ -z "$MODE" ]; then
    local default_mode="docker"
    if ! command -v docker >/dev/null 2>&1 && command -v systemctl >/dev/null 2>&1; then
      default_mode="docker"
    fi
    local chosen_mode
    chosen_mode="$(prompt_line "1) Deployment engine (docker / systemd)" "$default_mode")"
    case "$chosen_mode" in
      systemd|native|node) MODE="systemd" ;;
      *) MODE="docker" ;;
    esac
  fi

  if [ -z "$DOMAIN" ] && [ -z "$PUBLIC_IP" ] && [ "$FORCE_LOCAL" != "1" ]; then
    printf "   ${C_CYAN}Tip:${C_RESET} Enter a domain for automatic Let's Encrypt HTTPS, OR press Enter if you\n" > /dev/tty
    printf "   have NO domain (installer will auto-configure direct IP TLS 1.3 + 1-click pairing code!).\n" > /dev/tty
    DOMAIN="$(prompt_line "2) HTTPS domain name (press Enter if you have no domain)" "")"
    if [ -z "$DOMAIN" ]; then
      local guessed_ip
      guessed_ip="$(detect_server_ip)"
      if prompt_yes_no "   No domain entered. Enable direct IP TLS 1.3 access (no domain / no 80/443 needed)?" "y"; then
        PUBLIC_IP="$(prompt_line "   Server public or LAN/Tailscale IP" "${guessed_ip:-auto}")"
      fi
    fi
  fi

  PORT="$(prompt_line "3) Market Edge listen port" "$PORT")"

  if [ "$EXPLICIT_PRIVATE_READ" != "1" ]; then
    local default_priv="n"
    local saved_read
    saved_read="$(read_env_val MARKET_READ_TOKEN)"
    [ "${#saved_read}" -ge 32 ] && default_priv="y"
    if prompt_yes_no "4) Require key for reading snapshots too? (Recommended for private servers)" "$default_priv"; then
      PRIVATE_READ="true"
    else
      PRIVATE_READ="false"
    fi
    if has_tty; then
      EXPLICIT_PRIVATE_READ="1"
    fi
  fi
  validate_inputs
}

format_env_value() {
  local val
  val="$(printf '%s' "$1" | tr -d '\r\n')"
  case "$val" in
    "") printf "''" ;;
    *\'*)
      local esc="$val"
      esc="${esc//\\/\\\\}"
      esc="${esc//\"/\\\"}"
      printf '"%s"' "$esc"
      ;;
    *)
      printf "'%s'" "$val"
      ;;
  esac
}

unquote_env_value() {
  local raw="$1"
  case "$raw" in
    \'*\')
      printf '%s' "${raw:1:$((${#raw} - 2))}"
      ;;
    \"*\")
      TL_ENV_RAW="${raw:1:$((${#raw} - 2))}" awk 'BEGIN {
        s = ENVIRON["TL_ENV_RAW"]
        out = ""
        n = length(s)
        for (i = 1; i <= n; i++) {
          c = substr(s, i, 1)
          if (c == "\\" && i < n) {
            nx = substr(s, i + 1, 1)
            if (nx == "\\" || nx == "\"" || nx == "$") {
              out = out nx
              i++
              continue
            }
          }
          out = out c
        }
        printf "%s", out
      }'
      ;;
    *)
      printf '%s' "$raw"
      ;;
  esac
}

load_or_init_env_secrets() {
  local env_file="${INSTALL_DIR}/.env"
  mkdir -p "$INSTALL_DIR"
  chmod 700 "$INSTALL_DIR"

  local existing_contrib=""
  local existing_read=""
  local existing_admin=""
  if [ -f "$env_file" ]; then
    existing_contrib="$(read_env_val MARKET_CONTRIBUTE_TOKEN)"
    existing_read="$(read_env_val MARKET_READ_TOKEN)"
    existing_admin="$(read_env_val MARKET_ADMIN_TOKEN)"
  fi

  if [ -n "$CUSTOM_KEY" ]; then
    existing_contrib="$CUSTOM_KEY"
  elif [ "${#existing_contrib}" -lt 32 ]; then
    existing_contrib="$(generate_tlk_key)"
  fi
  if [ "${#existing_admin}" -lt 32 ]; then
    existing_admin="$(generate_tlk_key)"
  fi
  if [ "$EXPLICIT_PRIVATE_READ" = "1" ] && [ "$PRIVATE_READ" != "true" ]; then
    existing_read=""
  elif [ "$PRIVATE_READ" = "true" ] && [ "${#existing_read}" -lt 32 ]; then
    existing_read="$existing_contrib"
  elif [ "${#existing_read}" -lt 32 ]; then
    existing_read=""
  fi

  local trust_proxy="false"
  [ -n "$DOMAIN" ] && trust_proxy="true"

  local old_umask
  old_umask="$(umask)"
  umask 077
  cat > "$env_file" <<EOF
DEPLOY_MODE=$(format_env_value "$MODE")
DOMAIN=$(format_env_value "$DOMAIN")
PUBLIC_IP=$(format_env_value "$PUBLIC_IP")
PORT=$(format_env_value "$PORT")
ENABLE_WFM_POLLER=$(format_env_value "$ENABLE_POLLER")
WFM_POLL_INTERVAL_MS=$(format_env_value "$POLL_INTERVAL_MS")
TRUST_PROXY=$(format_env_value "$trust_proxy")
TRUSTED_PROXY_HOPS=1
RATE_LIMIT_PER_MIN=180
MARKET_CONTRIBUTE_TOKEN=$(format_env_value "$existing_contrib")
MARKET_READ_TOKEN=$(format_env_value "$existing_read")
MARKET_ADMIN_TOKEN=$(format_env_value "$existing_admin")
EOF
  umask "$old_umask"
  chmod 600 "$env_file"
}

deploy_docker_stack() {
  if ! install_docker_if_needed; then
    return 1
  fi

  local image_ref="$GHCR_IMAGE"
  info "Pulling prebuilt multi-arch image ${GHCR_IMAGE}..."
  if ! docker pull "$GHCR_IMAGE" >/dev/null 2>&1; then
    warn "GHCR unreachable or rate-limited; building image locally from official source..."
    mkdir -p "${INSTALL_DIR}/src"
    fetch_with_mirror "Dockerfile" "${INSTALL_DIR}/src/Dockerfile"
    fetch_with_mirror "model.mjs" "${INSTALL_DIR}/src/model.mjs"
    fetch_with_mirror "server.mjs" "${INSTALL_DIR}/src/server.mjs"
    if ! docker build -t "${APP_NAME}:local" "${INSTALL_DIR}/src"; then
      return 1
    fi
    image_ref="${APP_NAME}:local"
  fi

  if [ -n "$DOMAIN" ]; then
    cat > "${INSTALL_DIR}/Caddyfile" <<EOF
${DOMAIN} {
    encode zstd gzip
    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-Content-Type-Options "nosniff"
        Referrer-Policy "no-referrer"
        -Server
    }
    reverse_proxy market-edge:8791
}
EOF
    cat > "${INSTALL_DIR}/docker-compose.yml" <<EOF
services:
  market-edge:
    image: ${image_ref}
    container_name: ${APP_NAME}
    restart: unless-stopped
    read_only: true
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    tmpfs:
      - /tmp
    mem_limit: 128m
    ports:
      - "127.0.0.1:\${PORT:-8791}:8791"
    env_file:
      - .env
    environment:
      HOST: "0.0.0.0"
      PORT: "8791"
      MARKET_DB_PATH: "/data/market-edge.sqlite"
    volumes:
      - market_edge_data:/data

  caddy:
    image: caddy:2-alpine
    container_name: ${APP_NAME}-caddy
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
      - "443:443/udp"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - market_edge_caddy_data:/data
      - market_edge_caddy_config:/config
    depends_on:
      - market-edge

volumes:
  market_edge_data:
  market_edge_caddy_data:
  market_edge_caddy_config:
EOF
  elif [ -n "$PUBLIC_IP" ]; then
    generate_ip_tls_certs "$PUBLIC_IP"
    local bind_spec="0.0.0.0:\${PORT:-8791}:8791"
    local host_bind="0.0.0.0"
    case "$PUBLIC_IP" in
      *:*)
        bind_spec="[::]:\${PORT:-8791}:8791"
        host_bind="::"
        ;;
    esac
    cat > "${INSTALL_DIR}/docker-compose.yml" <<EOF
services:
  market-edge:
    image: ${image_ref}
    container_name: ${APP_NAME}
    restart: unless-stopped
    read_only: true
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    tmpfs:
      - /tmp
    mem_limit: 128m
    ports:
      - "${bind_spec}"
    env_file:
      - .env
    environment:
      HOST: "${host_bind}"
      PORT: "8791"
      MARKET_DB_PATH: "/data/market-edge.sqlite"
      MARKET_TLS_CERT_FILE: "/tls/server.crt"
      MARKET_TLS_KEY_FILE: "/tls/server.key"
    volumes:
      - market_edge_data:/data
      - ./tls:/tls:ro

volumes:
  market_edge_data:
EOF
  else
    cat > "${INSTALL_DIR}/docker-compose.yml" <<EOF
services:
  market-edge:
    image: ${image_ref}
    container_name: ${APP_NAME}
    restart: unless-stopped
    read_only: true
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    tmpfs:
      - /tmp
    mem_limit: 128m
    ports:
      - "127.0.0.1:\${PORT:-8791}:8791"
    env_file:
      - .env
    environment:
      HOST: "0.0.0.0"
      PORT: "8791"
      MARKET_DB_PATH: "/data/market-edge.sqlite"
    volumes:
      - market_edge_data:/data

volumes:
  market_edge_data:
EOF
  fi

  info "Starting Market Edge container stack..."
  (cd "$INSTALL_DIR" && docker compose up -d --remove-orphans)
}

node_supports_pqc() {
  local bin="$1"
  "$bin" -e "const [maj,min]=process.versions.node.split('.').map(Number);if(maj<24||(maj===24&&min<7))process.exit(1);require('node:sqlite');const c=require('node:crypto');if(typeof c.encapsulate!=='function'||typeof c.decapsulate!=='function')process.exit(1);c.generateKeyPairSync('ml-kem-768');c.generateKeyPairSync('ml-dsa-65');" >/dev/null 2>&1
}

ensure_node24_binary() {
  if command -v node >/dev/null 2>&1; then
    local sys_node
    sys_node="$(command -v node)"
    local major
    major="$("$sys_node" -p 'process.versions.node.split(".")[0]' 2>/dev/null || printf '0')"
    if [ "$major" -ge 24 ] && node_supports_pqc "$sys_node"; then
      printf '%s' "$sys_node"
      return 0
    fi
  fi

  local bundled_node="${INSTALL_DIR}/runtime/bin/node"
  if [ -x "$bundled_node" ] && node_supports_pqc "$bundled_node"; then
    printf '%s' "$bundled_node"
    return 0
  fi

  local arch
  arch="$(detect_arch)"
  local tarball="node-${NODE_VERSION}-linux-${arch}.tar.gz"
  local tmp_dir
  tmp_dir="$(mktemp -d)"
  info "Downloading isolated Node.js ${NODE_VERSION} (${arch}, OpenSSL 3.5 PQC) runtime..." >&2

  local primary_url="https://nodejs.org/dist/${NODE_VERSION}"
  local fallback_url="https://npmmirror.com/mirrors/node/${NODE_VERSION}"
  if [ "$PREFER_CN_MIRROR" = "1" ]; then
    primary_url="https://npmmirror.com/mirrors/node/${NODE_VERSION}"
    fallback_url="https://nodejs.org/dist/${NODE_VERSION}"
  fi

  local base_url="$primary_url"
  if ! curl -fsSL --connect-timeout 5 --max-time 20 "${base_url}/SHASUMS256.txt" -o "${tmp_dir}/SHASUMS256.txt" 2>/dev/null; then
    base_url="$fallback_url"
    curl -fsSL --connect-timeout 12 --max-time 45 "${base_url}/SHASUMS256.txt" -o "${tmp_dir}/SHASUMS256.txt"
  fi
  curl -fsSL --connect-timeout 12 --max-time 180 "${base_url}/${tarball}" -o "${tmp_dir}/${tarball}"

  local expected_sha
  expected_sha="$(awk -v f=" ${tarball}$" '$0 ~ f {print $1}' "${tmp_dir}/SHASUMS256.txt" | head -n1)"
  [ -n "$expected_sha" ] || die "Could not find ${tarball} checksum in SHASUMS256.txt"
  local actual_sha
  actual_sha="$(sha256sum "${tmp_dir}/${tarball}" | awk '{print $1}')"
  [ "$expected_sha" = "$actual_sha" ] || die "Node.js tarball SHA-256 verification failed!"

  rm -rf "${INSTALL_DIR}/runtime"
  mkdir -p "${INSTALL_DIR}/runtime"
  tar -xzf "${tmp_dir}/${tarball}" -C "${INSTALL_DIR}/runtime" --strip-components=1
  rm -rf "$tmp_dir"
  printf '%s' "$bundled_node"
}

deploy_systemd_service() {
  command -v systemctl >/dev/null 2>&1 || die "systemd not found on this host; use '--mode docker'."
  local node_bin
  node_bin="$(ensure_node24_binary)"

  local nologin_shell="/usr/sbin/nologin"
  [ -x "$nologin_shell" ] || nologin_shell="/sbin/nologin"
  [ -x "$nologin_shell" ] || nologin_shell="/bin/false"
  if ! id -u tennoledger >/dev/null 2>&1; then
    useradd --system --no-create-home --home-dir "$DATA_DIR" --shell "$nologin_shell" tennoledger
  fi

  mkdir -p "${INSTALL_DIR}/app" "$DATA_DIR"
  fetch_with_mirror "model.mjs" "${INSTALL_DIR}/app/model.mjs"
  fetch_with_mirror "server.mjs" "${INSTALL_DIR}/app/server.mjs"
  chown -R tennoledger:tennoledger "$DATA_DIR"
  chmod 700 "$DATA_DIR"
  chmod 755 "$INSTALL_DIR" "${INSTALL_DIR}/app"

  local host_bind="127.0.0.1"
  local extra_tls_env=""
  if [ -n "$PUBLIC_IP" ]; then
    generate_ip_tls_certs "$PUBLIC_IP"
    chmod 750 "${INSTALL_DIR}/tls"
    chgrp tennoledger "${INSTALL_DIR}/tls" "${INSTALL_DIR}/tls/server.key" "${INSTALL_DIR}/tls/server.crt" "${INSTALL_DIR}/tls/ca.crt"
    chmod 600 "${INSTALL_DIR}/tls/ca.key"
    chmod 640 "${INSTALL_DIR}/tls/server.key"
    chmod 644 "${INSTALL_DIR}/tls/server.crt" "${INSTALL_DIR}/tls/ca.crt"
    chmod 755 "$INSTALL_DIR"
    host_bind="0.0.0.0"
    case "$PUBLIC_IP" in
      *:*) host_bind="::" ;;
    esac
    extra_tls_env="$(printf 'Environment=MARKET_TLS_CERT_FILE=%s/tls/server.crt\nEnvironment=MARKET_TLS_KEY_FILE=%s/tls/server.key' "$INSTALL_DIR" "$INSTALL_DIR")"
  fi

  cat > "/etc/systemd/system/${APP_NAME}.service" <<EOF
[Unit]
Description=TennoLedger Market Edge Price Server (Post-Quantum Hardened)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=tennoledger
Group=tennoledger
WorkingDirectory=${INSTALL_DIR}/app
EnvironmentFile=${INSTALL_DIR}/.env
Environment=HOST=${host_bind}
Environment=MARKET_DB_PATH=${DATA_DIR}/market-edge.sqlite
${extra_tls_env}
ExecStart=${node_bin} ${INSTALL_DIR}/app/server.mjs
Restart=always
RestartSec=3
MemoryMax=160M
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=${DATA_DIR}

[Install]
WantedBy=multi-user.target
EOF

  systemctl daemon-reload
  systemctl enable --now "${APP_NAME}.service"
  systemctl restart "${APP_NAME}.service"

  if [ -n "$DOMAIN" ]; then
    if ! command -v caddy >/dev/null 2>&1; then
      warn "Caddy is not installed on host; install Caddy or point Nginx/Cloudflare Tunnel to http://127.0.0.1:${PORT}"
    else
      mkdir -p /etc/caddy/conf.d
      cat > "/etc/caddy/conf.d/${APP_NAME}.caddy" <<EOF
${DOMAIN} {
    encode zstd gzip
    reverse_proxy 127.0.0.1:${PORT}
}
EOF
      if ! grep -Fq "/etc/caddy/conf.d/*.caddy" /etc/caddy/Caddyfile 2>/dev/null; then
        printf '\nimport /etc/caddy/conf.d/*.caddy\n' >> /etc/caddy/Caddyfile
      fi
      systemctl reload caddy || systemctl restart caddy || true
    fi
  fi
}

install_management_cli() {
  local self_target="${INSTALL_DIR}/install.sh"
  if [ -f "$0" ] && [ "$(realpath "$0" 2>/dev/null || printf '')" != "$self_target" ]; then
    cp "$0" "$self_target"
  elif [ ! -f "$self_target" ]; then
    fetch_with_mirror "install.sh" "$self_target" || true
  fi
  if [ -f "$self_target" ]; then
    chmod 755 "$self_target"
    ln -sf "$self_target" "$CLI_BIN"
  fi
}

format_ip_host() {
  local ip="$1"
  case "$ip" in
    *:*) printf '[%s]' "$ip" ;;
    *)   printf '%s' "$ip" ;;
  esac
}

resolve_client_url() {
  local domain="$1"
  local pub_ip="$2"
  local port="$3"
  if [ -n "$domain" ]; then
    printf 'https://%s' "$domain"
  elif [ -n "$pub_ip" ]; then
    printf 'https://%s:%s' "$(format_ip_host "$pub_ip")" "$port"
  else
    printf 'http://127.0.0.1:%s' "$port"
  fi
}

check_autostart_state() {
  local mode="$1"
  if [ "$mode" = "systemd" ]; then
    if systemctl is-enabled --quiet "${APP_NAME}.service" 2>/dev/null; then
      printf 'enabled (systemd unit + Restart=always)'
    else
      printf 'disabled'
    fi
  else
    local docker_boot="manual"
    if systemctl is-enabled --quiet docker 2>/dev/null; then
      docker_boot="docker.service enabled"
    fi
    printf 'enabled (%s + container restart: unless-stopped)' "$docker_boot"
  fi
}

probe_local_pqc_endpoint() {
  local port="$1"
  local pub_ip="${2:-}"
  local ca_file="${INSTALL_DIR}/tls/ca.crt"
  local hosts="127.0.0.1"
  case "$pub_ip" in
    *:*) hosts="127.0.0.1 ::1" ;;
  esac

  if [ -n "$pub_ip" ] && [ -f "$ca_file" ]; then
    local node_probe=""
    if [ -x "${INSTALL_DIR}/runtime/bin/node" ]; then
      node_probe="${INSTALL_DIR}/runtime/bin/node"
    elif command -v node >/dev/null 2>&1 && node_supports_pqc "$(command -v node)"; then
      node_probe="$(command -v node)"
    fi
    local host
    if [ -n "$node_probe" ]; then
      for host in $hosts; do
        if "$node_probe" - "$host" "$port" "$ca_file" <<'NODE_EOF' 2>/dev/null
const fs = require('node:fs');
const https = require('node:https');
const [host, port, caPath] = process.argv.slice(2);
const req = https.get(
  {
    hostname: host,
    port: Number(port),
    path: '/api/v1/feed/pqc-keys',
    ca: fs.readFileSync(caPath),
    timeout: 2500,
  },
  res => {
    if (res.statusCode !== 200) process.exit(1);
    let body = '';
    res.setEncoding('utf8');
    res.on('data', c => { body += c; });
    res.on('end', () => { process.stdout.write(body); process.exit(0); });
  },
);
req.on('error', () => process.exit(1));
req.on('timeout', () => { req.destroy(); process.exit(1); });
NODE_EOF
        then
          return 0
        fi
      done
      return 1
    fi
    if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -Fxq "$APP_NAME"; then
      for host in $hosts; do
        if docker exec "$APP_NAME" node -e "const fs=require('node:fs'),https=require('node:https');https.get({hostname:process.argv[1],port:8791,path:'/api/v1/feed/pqc-keys',ca:fs.readFileSync('/tls/ca.crt'),timeout:2500},r=>{if(r.statusCode!==200)process.exit(1);let d='';r.setEncoding('utf8');r.on('data',c=>d+=c);r.on('end',()=>{process.stdout.write(d);process.exit(0);});}).on('error',()=>process.exit(1));" "$host" 2>/dev/null; then
          return 0
        fi
      done
      return 1
    fi
    for host in $hosts; do
      local url_host
      url_host="$(format_ip_host "$host")"
      if curl -fsSL --max-time 2 --cacert "$ca_file" "https://${url_host}:${port}/api/v1/feed/pqc-keys" 2>/dev/null; then
        return 0
      fi
    done
    return 1
  fi

  curl -fsSL --max-time 2 "http://127.0.0.1:${port}/api/v1/feed/pqc-keys" 2>/dev/null
}

wait_for_health_and_pqc() {
  local attempts=25
  local pqc_json=""
  local pub_ip
  pub_ip="$(read_env_val PUBLIC_IP)"
  while [ "$attempts" -gt 0 ]; do
    if pqc_json="$(probe_local_pqc_endpoint "$PORT" "$pub_ip")"; then
      if [ -n "$pqc_json" ]; then
        break
      fi
    fi
    sleep 1
    attempts=$((attempts - 1))
  done
  [ -n "$pqc_json" ] || die "Service did not pass health check on 127.0.0.1:${PORT}; check 'tl-market-edge logs'."
  printf '%s' "$pqc_json" | sed -n 's/.*"keyId":"\([^"]*\)".*/\1/p' | head -n1
}

read_env_val() {
  local key="$1"
  local env_file="${INSTALL_DIR}/.env"
  [ -f "$env_file" ] || return 0
  local raw
  raw="$(grep -E "^${key}=" "$env_file" | head -n1 | cut -d= -f2- || true)"
  unquote_env_value "$raw"
}

cmd_status() {
  local port
  port="$(read_env_val PORT)"
  [ -n "$port" ] || port="$PORT"
  local domain
  domain="$(read_env_val DOMAIN)"
  local pub_ip
  pub_ip="$(read_env_val PUBLIC_IP)"
  local mode
  mode="$(read_env_val DEPLOY_MODE)"
  info "Deployment mode : ${mode:-unknown}"
  info "Boot Auto-Start : $(check_autostart_state "${mode:-docker}")"
  info "Endpoint        : $(resolve_client_url "$domain" "$pub_ip" "$port")"
  probe_local_pqc_endpoint "$port" "$pub_ip" && printf '\n'
}

cmd_pairing() {
  require_root
  local port
  port="$(read_env_val PORT)"
  [ -n "$port" ] || port="$PORT"
  local domain
  domain="$(read_env_val DOMAIN)"
  local pub_ip
  pub_ip="$(read_env_val PUBLIC_IP)"
  local k
  k="$(read_env_val MARKET_CONTRIBUTE_TOKEN)"
  [ -n "$k" ] || die "No key found in ${INSTALL_DIR}/.env"
  local url
  url="$(resolve_client_url "$domain" "$pub_ip" "$port")"
  case "$url" in
    https://*)
      if [ -n "$pub_ip" ] && [ -f "${INSTALL_DIR}/tls/ca.crt" ]; then
        printf '%s\n' "$(build_pairing_code "$url" "$k" "${INSTALL_DIR}/tls/ca.crt")"
      else
        printf '%s\n' "$(build_pairing_code "$url" "$k" "")"
      fi
      ;;
    *)
      die "Pairing code applies to HTTPS deployments (--domain or --ip). For localhost use URL=${url} and 'sudo tl-market-edge key'."
      ;;
  esac
}

cmd_key() {
  require_root
  local k
  k="$(read_env_val MARKET_CONTRIBUTE_TOKEN)"
  [ -n "$k" ] || die "No key found in ${INSTALL_DIR}/.env"
  printf '%s\n' "$k"
}

cmd_logs() {
  local mode
  mode="$(read_env_val DEPLOY_MODE)"
  if [ "$mode" = "systemd" ]; then
    journalctl -u "${APP_NAME}.service" -f -n 80
  else
    (cd "$INSTALL_DIR" && docker compose logs -f --tail 80)
  fi
}

cmd_restart() {
  require_root
  local mode
  mode="$(read_env_val DEPLOY_MODE)"
  if [ "$mode" = "systemd" ]; then
    systemctl restart "${APP_NAME}.service"
  else
    (cd "$INSTALL_DIR" && docker compose restart)
  fi
  ok "Market Edge restarted."
}

cmd_update() {
  require_root
  local mode
  mode="$(read_env_val DEPLOY_MODE)"
  if [ "$mode" = "systemd" ]; then
    info "Updating Market Edge source files..."
    fetch_with_mirror "model.mjs" "${INSTALL_DIR}/app/model.mjs"
    fetch_with_mirror "server.mjs" "${INSTALL_DIR}/app/server.mjs"
    fetch_with_mirror "install.sh" "${INSTALL_DIR}/install.sh" || true
    chmod 755 "${INSTALL_DIR}/install.sh" 2>/dev/null || true
    systemctl restart "${APP_NAME}.service"
  else
    info "Pulling latest containers and recreating..."
    fetch_with_mirror "install.sh" "${INSTALL_DIR}/install.sh" || true
    chmod 755 "${INSTALL_DIR}/install.sh" 2>/dev/null || true
    if (cd "$INSTALL_DIR" && docker compose pull); then
      (cd "$INSTALL_DIR" && docker compose up -d --remove-orphans)
    else
      warn "Registry pull failed; rebuilding local image from latest source..."
      mkdir -p "${INSTALL_DIR}/src"
      fetch_with_mirror "Dockerfile" "${INSTALL_DIR}/src/Dockerfile"
      fetch_with_mirror "model.mjs" "${INSTALL_DIR}/src/model.mjs"
      fetch_with_mirror "server.mjs" "${INSTALL_DIR}/src/server.mjs"
      docker build -t "${APP_NAME}:local" "${INSTALL_DIR}/src"
      sed -i "s|image: .*tennoledger-market-edge.*|image: ${APP_NAME}:local|" "${INSTALL_DIR}/docker-compose.yml"
      (cd "$INSTALL_DIR" && docker compose up -d --remove-orphans)
    fi
  fi
  ok "Market Edge updated cleanly."
}

cmd_uninstall() {
  require_root
  if [ -f "/etc/systemd/system/${APP_NAME}.service" ]; then
    systemctl disable --now "${APP_NAME}.service" >/dev/null 2>&1 || true
    rm -f "/etc/systemd/system/${APP_NAME}.service"
    systemctl daemon-reload || true
  fi
  rm -f "/etc/caddy/conf.d/${APP_NAME}.caddy"
  if [ -f "${INSTALL_DIR}/docker-compose.yml" ] && command -v docker >/dev/null 2>&1; then
    if [ "$PURGE_DATA" = "1" ]; then
      (cd "$INSTALL_DIR" && docker compose down -v) || true
    else
      (cd "$INSTALL_DIR" && docker compose down) || true
    fi
  fi
  rm -f "$CLI_BIN"
  if [ "$PURGE_DATA" = "1" ]; then
    rm -rf "$INSTALL_DIR" "$DATA_DIR"
    ok "Uninstalled Market Edge and purged all persistent data."
  else
    rm -rf "${INSTALL_DIR}/app" "${INSTALL_DIR}/src" "${INSTALL_DIR}/runtime" "${INSTALL_DIR}/docker-compose.yml" "${INSTALL_DIR}/Caddyfile"
    ok "Uninstalled Market Edge service (kept ${INSTALL_DIR}/.env & data volumes; pass --purge to wipe)."
  fi
}

cmd_install() {
  validate_inputs
  interactive_wizard
  if [ "$PUBLIC_IP" = "auto" ]; then
    if [ "$DRY_RUN" = "1" ]; then
      PUBLIC_IP="203.0.113.10"
    else
      PUBLIC_IP="$(detect_server_ip)"
      [ -n "$PUBLIC_IP" ] || die "Could not auto-detect server IP; please pass '--ip <YOUR_SERVER_IP>' explicitly."
    fi
  fi
  validate_inputs

  if [ "$DRY_RUN" = "1" ]; then
    local dry_priv="$PRIVATE_READ"
    if [ "$EXPLICIT_PRIVATE_READ" = "0" ] && [ -r "${INSTALL_DIR}/.env" ]; then
      local existing_r
      existing_r="$(read_env_val MARKET_READ_TOKEN)"
      [ "${#existing_r}" -ge 32 ] && dry_priv="true"
    fi
    info "[DRY-RUN] Engine       : ${MODE}"
    info "[DRY-RUN] Endpoint     : $(resolve_client_url "$DOMAIN" "$PUBLIC_IP" "$PORT")"
    info "[DRY-RUN] TLS Mode     : $([ -n "$DOMAIN" ] && printf 'Caddy Let'\''s Encrypt' || ([ -n "$PUBLIC_IP" ] && printf 'Direct IP TLS 1.3 + Dedicated Pinned CA' || printf 'Localhost HTTP'))"
    info "[DRY-RUN] Auto-Start   : enabled on boot"
    info "[DRY-RUN] Private Read : ${dry_priv}"
    info "[DRY-RUN] WFM Poller   : ${ENABLE_POLLER} (${POLL_INTERVAL_MS}ms)"
    ok "[DRY-RUN] Validation succeeded with zero host changes."
    return 0
  fi

  require_root
  ensure_curl_and_ca
  load_or_init_env_secrets

  if [ "$MODE" = "systemd" ]; then
    deploy_systemd_service
  else
    if ! deploy_docker_stack; then
      if [ "$EXPLICIT_MODE" != "1" ] && command -v systemctl >/dev/null 2>&1; then
        warn "Docker registry / get.docker.com blocked on this network; auto-switching to native systemd + domestic Node 24 mirror..."
        MODE="systemd"
        load_or_init_env_secrets
        deploy_systemd_service
      else
        die "Docker deployment failed (if Docker Hub/GHCR is blocked in mainland China, re-run with '--mode systemd --cn')."
      fi
    fi
  fi

  install_management_cli
  local pqc_id
  pqc_id="$(wait_for_health_and_pqc)"
  local contrib_key
  contrib_key="$(read_env_val MARKET_CONTRIBUTE_TOKEN)"
  local client_url
  client_url="$(resolve_client_url "$DOMAIN" "$PUBLIC_IP" "$PORT")"
  local pairing_code=""
  if [ -n "$PUBLIC_IP" ] && [ -f "${INSTALL_DIR}/tls/ca.crt" ]; then
    pairing_code="$(build_pairing_code "$client_url" "$contrib_key" "${INSTALL_DIR}/tls/ca.crt")"
  elif [ -n "$DOMAIN" ]; then
    pairing_code="$(build_pairing_code "$client_url" "$contrib_key" "")"
  fi

  printf "\n${C_GREEN}${C_BOLD}✔ TennoLedger Market Edge is live, Auto-Start enabled, and Post-Quantum protected!${C_RESET}\n"
  printf "──────────────────────────────────────────────────────────────\n"
  printf "  ${C_BOLD}TennoLedger Client Settings${C_RESET} (Settings → General → Warframe.market):\n"
  if [ -n "$pairing_code" ]; then
    printf "  • ${C_BOLD}1-Click Pairing Code${C_RESET} (paste directly into Server URL box in TennoLedger):\n"
    printf "    ${C_YELLOW}%s${C_RESET}\n\n" "$pairing_code"
  fi
  printf "  • Server URL          : ${C_GREEN}%s${C_RESET}\n" "$client_url"
  printf "  • Access / Contrib Key: ${C_YELLOW}%s${C_RESET}\n" "$contrib_key"
  printf "  • PQC Identity (TOFU) : ${C_CYAN}%s${C_RESET} (ML-KEM-768 + ML-DSA-65)\n" "${pqc_id:-enabled}"
  printf "  • Boot Auto-Start     : ${C_GREEN}%s${C_RESET}\n" "$(check_autostart_state "$MODE")"
  printf "──────────────────────────────────────────────────────────────\n"
  printf "  ${C_BOLD}Management CLI:${C_RESET}\n"
  printf "    sudo tl-market-edge status     # Check health, auto-start & PQC fingerprint\n"
  printf "    sudo tl-market-edge pairing    # Reprint 1-click Pairing Code anytime\n"
  printf "    sudo tl-market-edge key        # Reprint raw 256-bit key\n"
  printf "    sudo tl-market-edge logs       # Follow live logs\n"
  printf "    sudo tl-market-edge update     # Zero-downtime update\n"
  printf "    sudo tl-market-edge uninstall  # Remove service\n\n"
}

main() {
  parse_args "$@"
  case "$ACTION" in
    install)   cmd_install ;;
    status)    cmd_status ;;
    pairing)   cmd_pairing ;;
    key)       cmd_key ;;
    logs)      cmd_logs ;;
    restart)   cmd_restart ;;
    update)    cmd_update ;;
    uninstall) cmd_uninstall ;;
    *)         die "Unknown command: $ACTION" ;;
  esac
}

if [ "${TL_INSTALL_LIB_ONLY:-0}" != "1" ]; then
  main "$@"
fi
