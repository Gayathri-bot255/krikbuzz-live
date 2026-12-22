// Folds dist-demo into one HTML file, for hosts that take a single page.
import { readFileSync, writeFileSync } from 'node:fs';
const read = (f) => readFileSync(`dist-demo/${f}`, 'utf8');
const html = read('index.html')
  .replace(/\s*<link rel="stylesheet".*?>/, () => `\n<style>${read('app.css')}</style>`)
  .replace(/\s*<script type="module".*?<\/script>/, '')
  .replace('</body>', () => `<script type="module">${read('app.js').replaceAll('</script', '<\\/script')}</script>\n  </body>`);
writeFileSync('dist-demo/single.html', html);
