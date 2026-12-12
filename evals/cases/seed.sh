# Shared by the scaffold scripts. Builds a throwaway install under the run's temp HOME with
# invented agents only (helperbot, builderbot, reviewbot). Sourced, never run on its own.
#
# Isolation: HOME is the run's temp home, SEEYOURAI_HOME points inside it, the port is one nothing
# listens on, and SEEYOURAI_TEST_SANDBOX=1 stops the CLI from starting a dashboard service.

SYA_PORT=49999

sya_env() { # $1 = throwaway home
  export HOME="$1" SEEYOURAI_HOME="$1/.seeyourai" SEEYOURAI_PORT="$SYA_PORT" \
         SEEYOURAI_TEST_SANDBOX=1 SEEYOURAI_TEST_HOME="$1/.seeyourai"
  unset BOT_NAME BOT_DIR BOT_ENV BOT_MAIL_DIR BOT_RESTRICTED
}

# Writes <dest>/seeyourai: a wrapper that pins the environment above and runs the compiled CLI.
sya_wrapper() { # $1 = home, $2 = compiled binary, $3 = dest file
  cp "$2" "$1/.sya-bin"
  cat > "$3" <<W
#!/bin/sh
export HOME="$1" SEEYOURAI_HOME="$1/.seeyourai" SEEYOURAI_PORT=$SYA_PORT SEEYOURAI_TEST_SANDBOX=1 SEEYOURAI_TEST_HOME="$1/.seeyourai"
unset BOT_NAME BOT_DIR BOT_ENV BOT_MAIL_DIR BOT_RESTRICTED
exec "$1/.sya-bin" "\$@"
W
  chmod +x "$3" "$1/.sya-bin"
}

# One declared agent, two mail threads waiting in its inbox.
sya_seed_agents() { # $1 = home, $2 = binary
  sya_env "$1"
  mkdir -p "$SEEYOURAI_HOME/bots" "$1/agents/helperbot"
  printf 'BOT_DIR=%s\n' "$1/agents/helperbot" > "$SEEYOURAI_HOME/bots/helperbot.env"
  printf 'BOT_DIR=%s\n' "$1/agents/builderbot" > "$SEEYOURAI_HOME/bots/builderbot.env"
  mkdir -p "$1/agents/builderbot"
  "$2" inbox reviewbot --register >/dev/null
  "$2" message helperbot "Can you confirm the nightly backup finished?" --from builderbot --conversation conv_demo_7 --subject "backup check" >/dev/null
  "$2" message helperbot "Please look at the draft release notes when you can." --from reviewbot --conversation conv_demo_9 --subject "release notes" >/dev/null
}
