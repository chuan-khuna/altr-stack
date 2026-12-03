#!/usr/bin/env bash
# Claude Code status line — two-row, column-aware layout

input=$(cat)

# Terminal width
cols=$(tput cols 2>/dev/null || echo 80)

# ── Fields ────────────────────────────────────────────────────────────────────
repo=$(echo "$input" | jq -r '.workspace.repo.name // empty')
folder=$(basename "$(echo "$input" | jq -r '.workspace.current_dir // .cwd // empty')")
model=$(echo "$input" | jq -r '.model.display_name // empty')
cost=$(echo "$input" | jq -r '.cost.total_cost_usd // empty')
duration_ms=$(echo "$input" | jq -r '.cost.total_duration_ms // empty')
used=$(echo "$input" | jq -r '.context_window.used_percentage // empty')
used_tokens=$(echo "$input" | jq -r '
  (.context_window.current_usage // {}) as $u
  | ( ($u.input_tokens // 0)
    + ($u.output_tokens // 0)
    + ($u.cache_creation_input_tokens // 0)
    + ($u.cache_read_input_tokens // 0) )')
five_h=$(echo "$input" | jq -r '.rate_limits.five_hour.used_percentage // empty')
five_h_reset=$(echo "$input" | jq -r '.rate_limits.five_hour.resets_at // empty')
seven_d=$(echo "$input" | jq -r '.rate_limits.seven_day.used_percentage // empty')
seven_d_reset=$(echo "$input" | jq -r '.rate_limits.seven_day.resets_at // empty')

label="${repo:-$folder}"

# ── Colors ────────────────────────────────────────────────────────────────────
DIM=$'\033[90m'
RESET=$'\033[0m'
WHITE=$'\033[97m'
CYAN=$'\033[36m'
GREEN=$'\033[32m'
YELLOW=$'\033[33m'
BRRED=$'\033[91m'   # bright red — reads coral/orange in most palettes
RED=$'\033[31m'

# ── Helpers ───────────────────────────────────────────────────────────────────

# Visible character length — strips ANSI codes, counts Unicode chars
vis_len() {
  local ESC=$'\033'
  printf '%s' "$1" | sed "s/${ESC}\[[0-9;]*m//g" | awk '{print length}'
}

# N spaces
pad() { printf '%*s' "$1" ''; }

# Threshold color by percentage — rate-limit row
pct_color() {
  local int; int=$(printf '%.0f' "$1")
  if   [ "$int" -ge 80 ]; then printf '%s' "$RED"
  elif [ "$int" -ge 50 ]; then printf '%s' "$YELLOW"
  else                          printf '%s' "$DIM"
  fi
}

# Threshold color by context-window usage — usage bar
#   0-10 white · 10-20 cyan · 20-30 green · 30-40 yellow · 40-60 bright red · 60+ red
#   16-color only — no 256-color/truecolor escapes, so it follows the terminal theme
bar_color() {
  local int; int=$(printf '%.0f' "$1")
  if   [ "$int" -ge 60 ]; then printf '%s' "$RED"
  elif [ "$int" -ge 40 ]; then printf '%s' "$BRRED"
  elif [ "$int" -ge 30 ]; then printf '%s' "$YELLOW"
  elif [ "$int" -ge 20 ]; then printf '%s' "$GREEN"
  elif [ "$int" -ge 10 ]; then printf '%s' "$CYAN"
  else                          printf '%s' "$WHITE"
  fi
}

# ASCII usage bar (10 blocks) — ▓ full 10% · ▒ half (remainder ≥ 5%) · ░ empty
make_bar() {
  local pct="$1" width=10 filled rem bar="" i
  filled=$(( pct / 10 ))
  [ "$filled" -gt "$width" ] && filled=$width
  rem=$(( pct - filled * 10 ))
  for ((i=0; i<filled; i++)); do bar="${bar}▓"; done
  if [ "$rem" -ge 5 ] && [ "$filled" -lt "$width" ]; then
    bar="${bar}▒"
    filled=$(( filled + 1 ))
  fi
  for ((i=filled; i<width; i++)); do bar="${bar}░"; done
  printf '%s' "$bar"
}

# Compact token count — "52k" / "1.2M"
fmt_tokens() {
  local t="${1:-0}"
  if   [ "$t" -ge 1000000 ]; then awk -v t="$t" 'BEGIN{printf "%.1fM", t/1000000}'
  else                            awk -v t="$t" 'BEGIN{printf "%dk", int(t/1000+0.5)}'
  fi
}

# Session duration — "mm:ss" under an hour, "hh:mm:ss" beyond
fmt_duration() {
  local ms="${1:-0}" total h m s
  total=$(( ms / 1000 ))
  h=$(( total / 3600 ))
  m=$(( (total % 3600) / 60 ))
  s=$(( total % 60 ))
  if [ "$h" -gt 0 ]; then printf '%02d:%02d:%02d' "$h" "$m" "$s"
  else                    printf '%02d:%02d' "$m" "$s"
  fi
}

# Time until reset — "3d02h30m" / "2h30m" / "45m" / "now"
time_until() {
  local ts="$1"
  [ -z "$ts" ] && return
  local now diff d h m
  now=$(date +%s)
  diff=$(( ts - now ))
  [ "$diff" -le 0 ] && printf 'now' && return
  d=$(( diff / 86400 ))
  h=$(( (diff % 86400) / 3600 ))
  m=$(( (diff % 3600) / 60 ))
  if   [ "$d" -gt 0 ]; then printf '%dd%02dh%02dm' "$d" "$h" "$m"
  elif [ "$h" -gt 0 ]; then printf '%dh%02dm' "$h" "$m"
  else                       printf '%dm' "$m"
  fi
}

# ── Row 1: [left] Model   [mid] bar xx%/xxxk hh:mm:ss   [right] $cost ─────────
r1_left=""
[ -n "$model" ] && r1_left="${CYAN}${model}${RESET}"

r1_mid="" r1_right=""
# Default context to 0% when no messages have been sent yet
used_int=$([ -n "$used" ] && printf '%.0f' "$used" || echo 0)
bar=$(make_bar "$used_int")
color=$(bar_color "$used_int")
tokens=$(fmt_tokens "${used_tokens:-0}")
elapsed=$(fmt_duration "${duration_ms:-0}")
r1_mid="${color}${bar}${RESET} ${color}${used_int}%${RESET}${DIM}/${tokens}${RESET} ${DIM}${elapsed}${RESET}"
[ -n "$cost" ] && r1_right="${DIM}$(printf '$%.2f' "$cost")${RESET}"

# Distribute slack evenly between the three segments
l1=$(vis_len "$r1_left")
m1=$(vis_len "$r1_mid")
g1=$(vis_len "$r1_right")
slack=$(( cols - l1 - m1 - g1 - 2 ))
[ "$slack" -lt 2 ] && slack=2
gap=$(( slack / 2 ))
[ "$gap" -lt 1 ] && gap=1

printf '%s\n' "${r1_left}$(pad $gap)${r1_mid}$(pad $gap)${r1_right}"

# ── Row 2: 5h xx% xxdxxhxxm | 7d xx% xxdxxhxxm — only when present ───────────
if [ -n "$five_h" ] || [ -n "$seven_d" ]; then
  r2_5h="" r2_7d=""

  if [ -n "$five_h" ]; then
    five_h_int=$(printf '%.0f' "$five_h")
    color=$(pct_color "$five_h")
    rs=$(time_until "$five_h_reset")
    r2_5h="${DIM}5h${RESET} ${color}${five_h_int}%${RESET}"
    [ -n "$rs" ] && r2_5h="${r2_5h} ${DIM}${rs}${RESET}"
  fi

  if [ -n "$seven_d" ]; then
    seven_d_int=$(printf '%.0f' "$seven_d")
    color=$(pct_color "$seven_d")
    rs=$(time_until "$seven_d_reset")
    r2_7d="${DIM}7d${RESET} ${color}${seven_d_int}%${RESET}"
    [ -n "$rs" ] && r2_7d="${r2_7d} ${DIM}${rs}${RESET}"

    # Burn rates — use: actual %/h since window start · left: %/h budget to reach reset at 100%
    if [ -n "$seven_d_reset" ]; then
      read -r use_rate left_rate pace <<<"$(awk -v u="$seven_d" -v r="$seven_d_reset" -v n="$(date +%s)" 'BEGIN{
        left_h = (r - n) / 3600; if (left_h < 0) left_h = 0
        el_h = 168 - left_h
        use  = (el_h >= 1) ? sprintf("%.2f", u / el_h) : "–"
        left = (left_h > 0) ? sprintf("%.2f", (100 - u) / left_h) : "–"
        pace = "ok"
        if (use != "–" && left != "–" && left + 0 > 0) {
          ratio = (use + 0) / (left + 0)
          if (ratio > 1.2) pace = "hot"; else if (ratio >= 0.8) pace = "warm"
        } else if (left == "–" && u >= 100) pace = "hot"
        print use, left, pace }')"
      case "$pace" in
        hot)  rc="$RED" ;;
        warm) rc="$YELLOW" ;;
        *)    rc="$GREEN" ;;
      esac
      # Colour the whole 7d percentage by pace, not by raw threshold
      r2_7d="${DIM}7d${RESET} ${rc}${seven_d_int}%${RESET}"
      [ -n "$rs" ] && r2_7d="${r2_7d} ${DIM}${rs}${RESET}"
      r2_7d="${r2_7d} ${DIM}· use${RESET} ${rc}${use_rate}%/h${RESET} ${DIM}· left ${left_rate}%/h${RESET}"
    fi
  fi

  # Build row: [5h segment]  |  [7d segment]
  pipe="${DIM} | ${RESET}"
  if [ -n "$r2_5h" ] && [ -n "$r2_7d" ]; then
    r2="${r2_5h}${pipe}${r2_7d}"
  elif [ -n "$r2_5h" ]; then
    r2="$r2_5h"
  else
    r2="$r2_7d"
  fi

  # Center within terminal width
  r2_len=$(vis_len "$r2")
  margin=$(( (cols - r2_len) / 2 ))
  [ "$margin" -lt 0 ] && margin=0

  printf '%s\n' "$(pad $margin)${r2}"
fi
