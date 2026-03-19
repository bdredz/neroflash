require("dotenv/config");
const HTTP = process.env.ALCHEMY_ZKSYNC_HTTP;
const POOLS = [
  "0xd0ce094412898760c2a5e37abec39b0e785b45ae",
  "0x7642e38867860d4512fcce1116e2fb539c5cdd21",
  "0x406501c05959e341efed908634ef71174f0b3f4a",
  "0x9ee3178701d91cc7b01d5b2d2cae65ccb29b3de4",
  "0x80115c708E12eDd42E504c1cD52Aea96C547c05c",
  "0xa6e443251d6b4ecd0bf7665834838ca8b4280a13",
  "0xd33a17c883d5aa79470cd2522abb213dc4017e01",
  "0xba137f17b86c37e1bdfac69ea135a260c8452082"
];
const KNOWN = {
  "5aea5775959fbc2557cc8789bc1bf90a239d9a91": "WETH",
  "1d17cbcf0d6d143135ae902365d2e5e2a16538d4": "USDC",
  "493257fd37edb34451f62edf8d2a0c418852ba4c": "USDT",
  "bbeb516fb02a01611cbbe0453fe3c580d7281011": "WBTC",
  "3355df6d4c9c3035724fd0e3914de96a5a83aaf4": "USDC.e",
  "5a7d6b2f92c77fad6ccabd7ee0624e64907eaf3e": "ZK",
  "28a487240e4d45cff17d4c4b5f1d9fbab23f7e0b": "HOLD",
};
async function call(to, data) {
  const r = await fetch(HTTP, {
    method: "POST", headers: {"content-type":"application/json"},
    body: JSON.stringify({jsonrpc:"2.0",id:1,method:"eth_call",params:[{to,data},"latest"]})
  });
  const j = await r.json();
  if (j.result && j.result !== "0x") return "0x" + j.result.slice(26);
  return null;
}
async function main() {
  for (const pool of POOLS) {
    const t0 = await call(pool, "0x0dfe1681");
    const t1 = await call(pool, "0xd21220a7");
    const t0name = t0 ? (KNOWN[t0.slice(2).toLowerCase()] || t0.slice(2,10)+"...") : "N/A";
    const t1name = t1 ? (KNOWN[t1.slice(2).toLowerCase()] || t1.slice(2,10)+"...") : "N/A";
    console.log(pool + ": " + t0name + " / " + t1name + " (t0=" + t0 + ", t1=" + t1 + ")");
  }
}
main();
