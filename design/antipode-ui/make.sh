cd "$(dirname "$0")"
python3 - <<'PY'
s=open('lib-ui.mjs').read()
s=s.replace("' + CSS + extraCss","' + CSS + ANTCSS + extraCss")
open('build-ui.mjs','w').write(s+open('states-ui.mjs').read())
PY
node build-ui.mjs
