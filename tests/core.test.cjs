const test = require("node:test");
const assert = require("node:assert/strict");
const { Index, doiKeys, years, extractPDF, textLines } = require("../addon/core.js");

const item = (id, title, author, year, doi = "") => ({
  id, libraryID: 1, title, author, years: [String(year)], dois: doiKeys(doi), pdfIDs: []
});
const ref = raw => ({ raw, dois: doiKeys(raw), years: years(raw), positions: [[0, 25, 30, 120, 42]] });
const document = (...refs) => ({ source: 1, libraryID: 1, refs: refs.map(ref) });

test("exact DOI, duplication, same-library matching, and deterministic live deletion", () => {
  const index = new Index();
  index.putDocument(100, document("Silva, R. (2019). Tactile controls. https://doi.org/10.1234/test."));
  assert.equal(index.unmatched.size, 1);
  index.putItem(2, item(2, "Tactile controls", "Silva", 2019, "10.1234/TEST"));
  assert.equal(index.links(1, "outgoing")[0].refs[0].method, "DOI");
  assert.equal(index.links(2, "incoming")[0].id, 1);
  index.putItem(4, { ...item(4, "Tactile controls", "Silva", 2019, "10.1234/test"), libraryID: 2 });
  assert.equal(index.links(1, "outgoing")[0].id, 2);
  index.putItem(3, item(3, "Tactile controls", "Silva", 2019, "10.1234/test"));
  assert.equal(index.links(1, "outgoing").length, 0);
  index.putItem(3, null);
  assert.equal(index.links(1, "outgoing")[0].id, 2);
  index.putItem(2, null);
  assert.equal(index.links(1, "outgoing").length, 0);
  assert.equal(index.unmatched.size, 1);
});

test("complete titles, accented authors, unrelated wording, and no self-link", () => {
  const index = new Index();
  index.putDocument(100, document("Schütte, S. (2005). Design of rocker switches for work-vehicles. Design Journal."));
  index.putItem(1, item(1, "Design of rocker switches for work-vehicles", "Schütte", 2005));
  index.putItem(3, item(3, "Design of push switches for work vehicles", "Schütte", 2008));
  assert.equal(index.links(1, "outgoing").length, 0);
  index.putItem(1, item(1, "An entirely different source", "Jones", 2020));
  index.putItem(2, item(2, "Design of rocker switches for work–vehicles", "Schütte", 2005));
  assert.equal(index.links(1, "outgoing")[0].refs[0].method, "完整标题");
  index.removeDocument(100);
  assert.equal(index.links(2, "incoming").length, 0);
});

test("the fuzzy route requires both an author and a year", () => {
  const index = new Index();
  const title = "Investigation of vibrotactile signals for vehicle interaction";
  index.putDocument(100, document("Chen, A. (2019). Investigaton of vibrotactile signals for vehicle interaction. A Journal."));
  index.putItem(2, item(2, title, "Wang", 2019));
  index.putItem(3, item(3, title, "Chen", 2018));
  assert.equal(index.links(1, "outgoing").length, 0);
  index.putItem(4, item(4, title, "Chen", 2019));
  assert.equal(index.links(1, "outgoing")[0].refs[0].method, "相似标题＋作者＋年份");
});

test("near identical titles with different part numbers do not fuzzy match", () => {
  const index = new Index();
  index.putDocument(100, document("Chen, A. (2019). Investigation of vibrotactile signals in vehicle interaction part 1. A Journal."));
  index.putItem(2, item(2, "Investigation of vibrotactile signals in vehicle interaction part 2", "Chen", 2019));
  assert.equal(index.links(1, "outgoing").length, 0);
});

test("a complete title and year do not override a contradictory first author", () => {
  const index = new Index();
  const title = "Haptic dials for automotive user interfaces";
  index.putDocument(100, document(`Chen, A., & Wang, B. (2021). ${title}. Journal of Haptics.`));
  index.putItem(2, item(2, title, "Wang", 2021));
  assert.equal(index.links(1, "outgoing").length, 0);
  index.putItem(3, item(3, title, "Chen", 2021));
  assert.equal(index.links(1, "outgoing")[0].id, 3);
  assert.equal(index.links(1, "outgoing")[0].refs[0].score, 0.98);
});

test("ambiguous DOI strings are retained without linking to one of several references", () => {
  const index = new Index();
  index.putDocument(100, document("Silva, R. (2019). Tactile controls. 10.1234/test; 10.5678/correction."));
  index.putItem(2, item(2, "Tactile controls", "Silva", 2019, "10.1234/test"));
  assert.equal(index.links(1, "outgoing").length, 0);
  assert.deepEqual(doiKeys("210.1234/coordinate https://doi.org/10.1000/my-\n  paper."), ["10.1000/my-paper"]);
});

function fixture(rows) {
  return {
    numPages: rows.length,
    getPage: async page => ({
      view: [0, 0, 600, 800],
      getTextContent: async () => ({
        styles: { default: { ascent: .8, descent: -.2 } },
        items: rows[page - 1].map(([str, x, y, width]) => ({
          str, width: width || Math.min(250, str.length * 4), transform: [9, 0, 0, 9, x, y], hasEOL: true, fontName: "default"
        }))
      })
    })
  };
}

test("heading boundaries, line coordinates and cross-page numbered entry", async () => {
  const pdf = fixture([
    [["DOI 10.1000/body", 50, 740], ["References", 50, 220],
      ["[1] Silva, R. (2019). Vibro-", 50, 180]],
    [["tactile controls in cabins. 10.1000/right", 68, 730],
      ["[2] A. Jones, “Design of interfaces inside a vehicle,” 2020.", 50, 715],
      ["Appendix A", 50, 690], ["[3] Chen, X. (2020). Invented ref. 10.1000/wrong", 50, 680]]
  ]);
  const result = await extractPDF(pdf);
  assert.equal(result.refs.length, 2);
  assert.equal(result.refs[0].dois[0], "10.1000/right");
  assert.match(result.refs[0].raw, /Vibrotactile/);
  assert.deepEqual(result.refs[0].positions.map(x => x[0]), [0, 1]);
});

test("unnumbered APA and Chinese references are split after a section heading", async () => {
  const result = await extractPDF(fixture([[["参考文献", 25, 740],
    ["杨晓明，赵文。车辆触觉反馈系统研究[J]。学报，2021。", 25, 710],
    ["Jones, A. (2022). Haptic dials as interfaces.", 25, 695],
    ["Part II. Interface studies.", 43, 684],
    ["Li, Y. (2020). Reliable vehicle interactions.", 25, 669]]]));
  assert.equal(result.refs.length, 3);
  assert.equal(result.refs[1].positions.length, 2);
});

test("undated APA and numbered IEEE and Chinese references match without a DOI", async () => {
  const result = await extractPDF(fixture([[["References", 25, 740],
    ["Jones, A. (n.d.). Testing pressure thresholds for tactile feedback. Lab notes.", 25, 710],
    ["[1] A.-M. Müller and R. Jones, “Tactile feedback in traffic,” Proc. AutoUI, 2022.", 25, 695],
    ["[2] 杨晓明，赵文。车辆触觉反馈系统研究[J]。学报，2021。", 25, 680]]]));
  assert.equal(result.refs.length, 3);
  const index = new Index();
  index.putDocument(100, { source: 1, libraryID: 1, refs: result.refs });
  index.putItem(2, { ...item(2, "Testing pressure thresholds for tactile feedback", "Jones", 2022), years: [] });
  index.putItem(3, item(3, "Tactile feedback in traffic", "Müller", 2022));
  index.putItem(4, item(4, "车辆触觉反馈系统研究", "杨晓明", 2021));
  assert.deepEqual(index.links(1, "outgoing").map(x => [x.id, x.refs[0].score]), [[2, 0.96], [3, 0.98], [4, 0.98]]);
});

test("ordinary text starting with a section word stays in the reference", async () => {
  const result = await extractPDF(fixture([[["References", 25, 740],
    ["[1] Chen, B. (2020).", 25, 710],
    ["Funding patterns for public science. Journal.", 35, 695],
    ["[2] Davies, C. (2019). Haptic controls near roads.", 25, 680],
    ["Appendix A. Additional observations", 25, 655],
    ["[3] A further numbered paragraph.", 25, 640]]]));
  assert.equal(result.refs.length, 2);
  assert.match(result.refs[0].raw, /Funding patterns/);
});

test("a repeated References header keeps entries from the preceding page", async () => {
  const result = await extractPDF(fixture([
    [["Article title", 25, 740], ["References", 25, 210], ["[1] Jones, H. (2011). Controls.", 25, 180]],
    [["References", 25, 740], ["[2] Chen, M. (2019). Haptic devices.", 25, 710]]
  ]));
  assert.equal(result.refs.length, 2);
  assert.equal(result.refs[0].positions[0][0], 0);
  assert.equal(result.refs[1].positions[0][0], 1);
  assert.doesNotMatch(result.refs[0].raw, /References/);
});

test("wrapped DOI decimals do not make a hanging-indent bibliography numbered", async () => {
  const result = await extractPDF(fixture([[["References", 72, 740],
    ["Doe, J. (2020). Design for tactile displays. Journal. https://doi.org/", 72, 710],
    ["10.3389/fpsyg.2020.01470", 82, 697],
    ["Silva, C. (2021). Interactions on the move. Journal. https://doi.org/10.", 72, 683],
    ["1145/1234567.8901234", 82, 671],
    ["Wang, Y. (2022). Feedback for electric vehicles. Journal. https://doi.org/10.1016/j.", 72, 658],
    ["ijhcs.2022.04.001", 82, 646],
    ["SAE International. (n.d.). [Online]. https://www.sae.org/", 72, 632]]]));
  assert.deepEqual(result.refs.map(ref => ref.dois), [
    ["10.3389/fpsyg.2020.01470"], ["10.1145/1234567.8901234"], ["10.1016/j.ijhcs.2022.04.001"], []
  ]);
  assert.deepEqual(result.refs.map(ref => ref.positions.length), [2, 2, 2, 1]);
});

test("two-column reading order", async () => {
  const pdf = fixture([[["References", 40, 780, 68],
    ["[1] Chen (2020). Left first title.", 40, 720], ["[5] Chen (2020). Right first title.", 322, 720],
    ["[2] Chen (2020). Left second title.", 40, 700], ["[6] Chen (2020). Right second title.", 322, 700],
    ["[3] Chen (2020). Left third title.", 40, 680], ["[7] Chen (2020). Right third title.", 322, 680],
    ["[4] Chen (2020). Left fourth title.", 40, 660], ["[8] Chen (2020). Right fourth title.", 322, 660]]]);
  const page = await pdf.getPage(1);
  assert.equal(textLines(page, await page.getTextContent(), 0)[4].text.slice(0, 3), "[4]");
  const result = await extractPDF(pdf);
  assert.equal(result.refs.length, 8);
  assert.equal(result.refs[4].raw.slice(0, 3), "[5]");
});

test("image-only and body-only PDFs safely have no references", async () => {
  assert.equal((await extractPDF(fixture([[]]))).status, "ocr-required");
  assert.equal((await extractPDF(fixture([[["Title. 10.1000/paper-body", 25, 700]]]))).status, "no-references");
});
