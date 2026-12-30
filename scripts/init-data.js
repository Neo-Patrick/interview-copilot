// 初始化本地运行时数据：从 templates/ 与 config/ 示例复制（已存在的文件默认跳过）
// 用法: node scripts/init-data.js [--force]
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const force = process.argv.includes('--force');

const copies = [
  ['config/local.example.json', 'config/local.json'],
  ['templates/kb.example.json', 'data/kb.json'],
  ['templates/scene-profiles.example.json', 'data/scene-profiles.json'],
  ['templates/pinned.example.json', 'data/pinned.json'],
  ['templates/facts.example.md', 'data/facts.md'],
  ['templates/docs-map.example.json', 'data/docs-map.json'],
  ['templates/asr-fixes.example.json', 'data/asr-fixes.json'],
  ['templates/profile/resume.example.md', 'data/profile/resume.md'],
  ['templates/profile/self-intro.example.md', 'data/profile/self-intro.md'],
  ['templates/profile/projects.example.md', 'data/profile/projects.md'],
];

let copied = 0;
let skipped = 0;
let failed = 0;

for (const [srcRel, dstRel] of copies) {
  const src = path.join(ROOT, srcRel);
  const dst = path.join(ROOT, dstRel);
  if (!fs.existsSync(src)) {
    console.error('缺少模板:', srcRel);
    failed++;
    continue;
  }
  if (fs.existsSync(dst) && !force) {
    console.log('已存在，跳过:', dstRel);
    skipped++;
    continue;
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  console.log('已生成:', dstRel);
  copied++;
}

console.log(`初始化完成：新生成 ${copied} 个，跳过 ${skipped} 个${force ? '（--force 已覆盖）' : ''}。`);
if (failed) {
  console.error(`有 ${failed} 个模板缺失，请检查仓库文件是否完整。`);
  process.exit(1);
}
