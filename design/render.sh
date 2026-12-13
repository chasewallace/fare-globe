cd /workspace/fare-globe-design/apple
python3 - <<'PY'
s=open('lib.mjs').read().replace('export { };','')
s=s.replace("const x0=Math.floor((cx-R-2)*S), y0=Math.floor((cy-R-2)*S), bw=Math.ceil((2*R+4)*S), bh=bw;","const ax=Math.floor((cx-R-2)*S), ay=Math.floor((cy-R-2)*S), ax2=ax+Math.ceil((2*R+4)*S), ay2=ay+Math.ceil((2*R+4)*S); const x0=Math.max(0,ax), y0=Math.max(0,ay), bw=Math.min(cv.width,ax2)-x0, bh=Math.min(cv.height,ay2)-y0;")
s=s.replace('<\\/script>','</script>')
open('build.mjs','w').write(s+open('states.mjs').read())
PY
MODE=${MODE:-standard} node build.mjs
