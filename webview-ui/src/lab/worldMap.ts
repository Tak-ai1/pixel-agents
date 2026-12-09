/**
 * Lab fork (ADR-016): the intruders' wall map. A coarse equirectangular world, hand-drawn at
 * 44 × 22 (one pixel ≈ 8°), and approximate centres for the countries the honeypot reports
 * (French names, as the broadcaster sends them). Countries only: never an address.
 */

export const MAP_W = 44;
export const MAP_H = 22;

// prettier-ignore
export const WORLD: readonly string[] = [
  '                                            ',
  '        #####  ####         ##########      ',
  ' ####  ######## ###    ### ################ ',
  '  ############   ##    #################### ',
  '    ##########      # ######################',
  '     #########      ###### ############ ##  ',
  '     ########       ###### ########### ##   ',
  '      #####         ######### #######       ',
  '       ###         #########  ### ###       ',
  '         ##        #########   #  ### #     ',
  '            ####     ######      #####      ',
  '            ######    #####       ######    ',
  '            ######     #### #       ###     ',
  '             ####      ####        #####    ',
  '             ###       ###         #####    ',
  '             ##                     ###  #  ',
  '             ##                          #  ',
  '             #                              ',
  '                                            ',
  '                                            ',
  '   ####################################     ',
  '############################################',
];

/** [longitude, latitude] by normalised French name. */
const COUNTRIES: Record<string, [number, number]> = {
  chine: [104, 35],
  'etats unis': [-98, 39],
  russie: [45, 56],
  inde: [78, 21],
  bresil: [-51, -10],
  vietnam: [106, 16],
  indonesie: [113, -2],
  'coree du sud': [128, 36],
  'coree du nord': [127, 40],
  japon: [138, 36],
  taiwan: [121, 24],
  'hong kong': [114, 22],
  singapour: [104, 1],
  thailande: [101, 15],
  malaisie: [102, 4],
  philippines: [122, 13],
  cambodge: [105, 12],
  laos: [103, 18],
  birmanie: [96, 21],
  myanmar: [96, 21],
  bangladesh: [90, 24],
  pakistan: [69, 30],
  nepal: [84, 28],
  'sri lanka': [81, 8],
  mongolie: [104, 47],
  kazakhstan: [67, 48],
  ouzbekistan: [64, 41],
  iran: [53, 32],
  irak: [44, 33],
  syrie: [38, 35],
  turquie: [35, 39],
  israel: [35, 31],
  liban: [36, 34],
  jordanie: [36, 31],
  'arabie saoudite': [45, 24],
  'emirats arabes unis': [54, 24],
  qatar: [51, 25],
  koweit: [48, 29],
  georgie: [43, 42],
  armenie: [45, 40],
  azerbaidjan: [48, 40],
  allemagne: [10, 51],
  france: [2, 46],
  'pays bas': [5, 52],
  belgique: [4, 50],
  'royaume uni': [-2, 54],
  irlande: [-8, 53],
  espagne: [-4, 40],
  portugal: [-8, 39],
  italie: [12, 43],
  suisse: [8, 47],
  autriche: [14, 47],
  pologne: [19, 52],
  tchequie: [15, 50],
  hongrie: [19, 47],
  roumanie: [25, 46],
  bulgarie: [25, 43],
  serbie: [21, 44],
  grece: [22, 39],
  ukraine: [31, 49],
  bielorussie: [28, 53],
  moldavie: [29, 47],
  lituanie: [24, 55],
  lettonie: [25, 57],
  estonie: [25, 59],
  finlande: [26, 64],
  suede: [15, 62],
  norvege: [9, 61],
  danemark: [10, 56],
  egypte: [30, 27],
  maroc: [-7, 32],
  algerie: [3, 28],
  tunisie: [9, 34],
  nigeria: [8, 9],
  ghana: [-1, 8],
  kenya: [38, 0],
  'afrique du sud': [25, -29],
  seychelles: [55, -4],
  canada: [-106, 56],
  mexique: [-102, 23],
  panama: [-80, 9],
  colombie: [-74, 4],
  venezuela: [-66, 7],
  equateur: [-78, -1],
  perou: [-75, -9],
  chili: [-71, -33],
  argentine: [-64, -34],
  australie: [134, -25],
  'nouvelle zelande': [174, -41],
};

export function normaliseCountry(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’'-]/g, ' ') // GeoLite2 writes « États Unis », the table « États-Unis »
    .replace(/\s+/g, ' ')
    .trim();
}

/** Map pixel (0..MAP_W, 0..MAP_H) of a country, or null if unknown. */
export function countryPixel(name: string): { x: number; y: number } | null {
  const lonLat = COUNTRIES[normaliseCountry(name)];
  if (!lonLat) return null;
  const [lon, lat] = lonLat;
  return { x: ((lon + 180) / 360) * MAP_W, y: ((90 - lat) / 180) * MAP_H };
}
