/* Pixel-art weather icons, drawn on a 16 x 16 grid. Each letter is a colour, "." is empty.
   pixelIcon("rain") returns an SVG. Edit the pictures or colours below to restyle them. */
const pixelIcon = (() => {
  const COLORS = {
    O: "#F08A24", Y: "#FFC93C", L: "#FFE99A",               // sun: rays, body, shine
    B: "#6F86A6", W: "#FFFFFF", S: "#D3DEEC",               // white cloud: edge, body, shade
    b: "#3F4A61", w: "#93A1B8", s: "#75839C",               // dark cloud
    R: "#2F7FE0", I: "#6DB9F2", F: "#97A5B5", Z: "#FFB800", // rain, snow, fog, lightning
  };
  const SUN = [
    "................",
    ".......OO.......",
    "..O....OO....O..",
    "...O........O...",
    ".....OYYYYO.....",
    "....OYYYYYYO....",
    "....YYLLYYYY....",
    ".OO.YYLYYYYY.OO.",
    ".OO.YYYYYYYY.OO.",
    "....YYYYYYYY....",
    "....OYYYYYYO....",
    ".....OYYYYO.....",
    "...O........O...",
    "..O....OO....O..",
    ".......OO.......",
  ];
  const SMALL_SUN = [
    "O...O...O",
    ".O.....O.",
    "...YYY...",
    "..YLYYY..",
    "O.YYYYY.O",
    "..YYYYY..",
    "...YYY...",
  ];
  const CLOUD = [
    "....BBBB......",
    "...BWWWWBB....",
    "..BWWWWWWWB...",
    ".BBWWWWWWWWB..",
    "BWWWWWWWWWWWB.",
    "BWWWWWWWWWWWWB",
    "BSSSSSSSSSSSSB",
    ".BBBBBBBBBBBB.",
  ];
  const DARK = CLOUD.map((row) => row.replace(/[BWS]/g, (c) => c.toLowerCase()));
  const SMALL_CLOUD = ["..BBB...", ".BWWWB..", "BWWWWWB.", "BSSSSSSB", ".BBBBBB."];
  const DRIZZLE = ["..R...R...R.", ".R...R...R.."];
  const RAIN = ["..R..R..R..R", ".R..R..R..R.", "............", "R..R..R..R..", "..R..R..R..."];
  const HEAVY = ["...RR..RR..RR", "..RR..RR..RR.", ".............", "..RR..RR..RR.", ".RR..RR..RR.."];
  const BOLT = ["...ZZ", "..ZZ.", ".ZZZZ", "...Z.", "..Z.."];
  const STORM_RAIN = ["R.........R", "R.........R", "...........", ".R.......R.", ".R.......R."];
  const SNOW = [".I...I...I.", "III.III.III", ".I...I...I.", "...I...I...", "..III.III..", "...I...I..."];
  const FOG = [".FFFFFFFFFF...", "..............", "FFFFFFFFFFFFFF", "..............", "..FFFFFFFFFF.."];

  // Each icon is a stack of [picture, x, y], drawn from back to front
  const ICONS = {
    clear: [[SUN, 0, 0]],
    mostlyClear: [[SUN, 0, 0], [SMALL_CLOUD, 8, 10]],
    partlyCloudy: [[SMALL_SUN, 7, 0], [CLOUD, 1, 5]],
    cloudy: [[CLOUD, 1, 4]],
    fog: [[CLOUD, 1, 1], [FOG, 1, 10]],
    drizzle: [[SMALL_SUN, 7, 0], [CLOUD, 1, 4], [DRIZZLE, 2, 13]],
    rain: [[CLOUD, 1, 2], [RAIN, 2, 11]],
    heavyRain: [[DARK, 1, 2], [HEAVY, 1, 11]],
    storm: [[DARK, 1, 1], [STORM_RAIN, 2, 10], [BOLT, 5, 9]],
    snow: [[CLOUD, 1, 1], [SNOW, 2, 10]],
  };
  const cache = {};
  return (name) => {
    if (!cache[name]) {
      const grid = {};
      for (const [picture, dx, dy] of ICONS[name] || ICONS.cloudy) {
        picture.forEach((row, y) => [...row].forEach((c, x) => { if (c !== ".") grid[`${x + dx} ${y + dy}`] = c; }));
      }
      const paths = {};
      for (const [at, c] of Object.entries(grid)) paths[c] = (paths[c] || "") + `M${at}h1v1h-1z`;
      cache[name] = `<svg class="px" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">${
        Object.entries(paths).map(([c, d]) => `<path fill="${COLORS[c]}" d="${d}"/>`).join("")}</svg>`;
    }
    return cache[name];
  };
})();
