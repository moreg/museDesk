const { profile } = require("./core");
const fs = require("node:fs/promises");
async function records(file, existing) {
  if ((await fs.stat(file)).size > 2 * 1024 * 1024)
    throw Error("文件不能超过 2 MB");
  let rows;
  if (/\.xlsx$/i.test(file))
    rows = await require("read-excel-file/node").readSheet(file);
  else {
    const data = (await fs.readFile(file, "utf8")).replace(/^\uFEFF/, "");
    rows = /\.csv$/i.test(file)
      ? require("csv-parse/sync").parse(data, {
          skip_empty_lines: true,
          relax_column_count: true,
        })
      : data.split(/\r?\n/).map((x) => [x]);
  }
  const seen = new Set(existing.map((a) => a.name.toLowerCase())),
    fresh = [];
  for (const [i, row] of rows.entries()) {
    const name = String(row[0] ?? "").trim();
    if (
      !name ||
      (!i && /^(邮箱|账号|备注|email|name|account)$/i.test(name)) ||
      seen.has(name.toLowerCase())
    )
      continue;
    if (name.length > 128 || /[\r\n\t]/.test(name))
      throw Error(`第 ${i + 1} 行格式不符，请每行提供一个账号名称`);
    seen.add(name.toLowerCase());
    fresh.push({ ...profile("导入"), name, enabled: false });
    if (fresh.length > 1000) throw Error("单次最多导入 1000 条");
  }
  return fresh;
}
module.exports = records;
