// Hız ölçümü için örnek dosyalar: node scripts/bench-samples.js <klasör>
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const XLSX = require('xlsx');
const ffmpeg = require('ffmpeg-static');

const JSZip = require('jszip');

const dir = process.argv[2];
fs.mkdirSync(dir, { recursive: true });
const make = (name, ...args) => execFileSync(ffmpeg, ['-v', 'error', '-y', ...args, path.join(dir, name)]);
const picture = (size) => ['-f', 'lavfi', '-i', `testsrc2=size=${size}`, '-frames:v', '1'];
const clip = ['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-t', '5', '-pix_fmt', 'yuv420p'];

make('foto-24mp.jpg', ...picture('6000x4000'));
make('resim.png', ...picture('1920x1080'));
make('resim.tga', ...picture('1920x1080'));
make('video.mp4', ...clip);
make('video.avi', ...clip);
fs.writeFileSync(path.join(dir, 'kod.js'), 'function f(a) { return a + 1; } // satır\n'.repeat(3000));

const rows = Array.from({ length: 5000 }, (_, i) => [i, `ürün ${i}`, i * 3]);
const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Sayfa1');
XLSX.writeFile(book, path.join(dir, 'tablo.xlsx'));

// 60 sayfalık PDF
const pages = 60;
const objects = ['<< /Type /Catalog /Pages 2 0 R >>',
  `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${i + 4} 0 R`).join(' ')}] /Count ${pages} >>`,
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
for (let i = 0; i < pages; i++) {
  objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pages + 4 + i} 0 R >>`);
}
for (let i = 0; i < pages; i++) {
  const text = `BT /F1 12 Tf 40 800 Td 14 TL ${Array(50).fill(`(Sayfa ${i + 1}: deneme satiri) '`).join(' ')} ET`;
  objects.push(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
}
let pdf = '%PDF-1.4\n';
const offsets = objects.map((body, i) => {
  const at = pdf.length;
  pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  return at;
});
const xref = pdf.length;
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
fs.writeFileSync(path.join(dir, 'belge.pdf'), pdf, 'latin1');

// Küçük bir Word belgesi ve Türkçe karakterli, boşluklu bir ad.
const word = new JSZip();
word.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
word.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
word.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Deneme belgesi</w:t></w:r></w:p></w:body></w:document>');
word.generateAsync({ type: 'nodebuffer' }).then((data) => fs.writeFileSync(path.join(dir, 'Ölçüm belgesi 1.docx'), data));
fs.copyFileSync(path.join(dir, 'resim.png'), path.join(dir, 'Ekran görüntüsü ğüşı.png'));
