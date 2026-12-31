#!/bin/sh
# SessionStart hook: passes the plugin's data folder and options on to the commands Claude runs, in a file only its owner may read because it holds the keys, with plugin.json's default workspace when neither the option nor an earlier init names one, puts a checkout's bin/ on their PATH, and reports an incomplete setup, a doctor that fails to run included.
app=$(cd "$(dirname "$0")/.." && pwd)
if [ -n "$CLAUDE_PLUGIN_ROOT" ] && [ -z "$CLAUDE_PLUGIN_OPTION_WORKSPACE" ] && ! grep -q '"workspace"' "$CLAUDE_PLUGIN_DATA/settings.local.json" 2> /dev/null; then
  export CLAUDE_PLUGIN_OPTION_WORKSPACE='~/my-brickineer'
fi
if [ -n "$CLAUDE_ENV_FILE" ]; then
  if [ -n "$CLAUDE_PLUGIN_ROOT" ]; then
    : >> "$CLAUDE_ENV_FILE"
    chmod 600 "$CLAUDE_ENV_FILE"
    for name in CLAUDE_PLUGIN_DATA CLAUDE_PLUGIN_OPTION_LANGUAGE CLAUDE_PLUGIN_OPTION_WORKSPACE CLAUDE_PLUGIN_OPTION_OPENAIAPIKEY CLAUDE_PLUGIN_OPTION_REBRICKABLEAPIKEY; do
      eval "value=\${$name:-}"
      if [ -n "$value" ]; then printf "export %s='%s'\n" "$name" "$(printf '%s' "$value" | sed "s/'/'\\\\''/g")" >> "$CLAUDE_ENV_FILE"; fi
    done
  else
    printf "export PATH='%s':\"\$PATH\"\n" "$app/bin" >> "$CLAUDE_ENV_FILE"
  fi
fi
message=$("$app/bin/brickineer" doctor --quiet 2> /dev/null)
if [ $? -ne 0 ] && [ -z "$message" ]; then message="Brickineer setup is incomplete: brickineer doctor failed to run. Ask Claude to set up Brickineer, or run \`brickineer doctor\` for details."; fi
if [ -n "$message" ]; then printf '{"systemMessage": "%s", "hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": "%s"}}\n' "$message" "$message"; fi
exit 0
