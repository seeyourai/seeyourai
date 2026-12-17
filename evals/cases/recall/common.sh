# Shared by the recall scaffolds. Sourced, never run on its own.
# Copies the invented helperbot brain (fixture/) into the run's working folder, so a fresh session starts in it.
recall_setup() {
  if [ -d "$HOME/.seeyourai/bots" ]; then echo "refusing: HOME looks like a real install" >&2; exit 1; fi
  cp -R "$here/../fixture/." .
  [ -f CLAUDE.md ] && [ -f memory/MEMORY.md ] || { echo "fixture was not copied" >&2; exit 1; }
}
