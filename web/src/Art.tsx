import type { ReactNode } from 'react';

/** Small drawings of the food, seen from above. Only pink and white, like the rest of the site. They are decoration, so screen readers skip them. */
const Plate = ({ children }: { children: ReactNode }) => <><circle cx="32" cy="32" r="30" fill="#FFFFFF" stroke="#F6DBE6" strokeWidth="1.500" /><circle cx="32" cy="32" r="23" fill="none" stroke="#FEFAFC" strokeWidth="1.500" />{children}</>;
const Bowl = ({ fill, children }: { fill: string; children?: ReactNode }) => <><circle cx="32" cy="32" r="30" fill="#D35085" /><circle cx="32" cy="32" r="27.500" fill="#E79DBB" /><circle cx="32" cy="32" r="24" fill={fill} />{children}</>;
const Leaves = () => <g fill="#D34D83"><ellipse cx="25" cy="21" rx="3.500" ry="1.800" transform="rotate(-30 25 21)" /><ellipse cx="44" cy="38" rx="3.500" ry="1.800" transform="rotate(40 44 38)" /><ellipse cx="29" cy="46" rx="3" ry="1.600" transform="rotate(10 29 46)" /></g>;
const dots = (points: number[][], r: number, fill: string) => <g fill={fill}>{points.map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} />)}</g>;
const cubes = (points: number[][], fill: string, size = 9) => <g fill={fill}>{points.map(([x, y, turn = 0]) => <rect key={`${x}-${y}`} x={x! - size / 2} y={y! - size / 2} width={size} height={size} rx="2" transform={`rotate(${turn} ${x} ${y})`} />)}</g>;
const Chutney = ({ x, y, fill }: { x: number; y: number; fill: string }) => <><circle cx={x} cy={y} r="6.500" fill="#FAE9F0" /><circle cx={x} cy={y} r="4.800" fill={fill} /></>;

const curry = (gravy: string, piece: string, square = true) => <Bowl fill={gravy}>
  <path d="M15 34c6-9 13 5 19-3s10-5 14-1" fill="none" stroke="#FFFFFF" strokeOpacity=".45" strokeWidth="2.500" strokeLinecap="round" />
  {square ? cubes([[25, 28, 15], [39, 26, -20], [32, 40, 30]], piece) : dots([[25, 28], [40, 27], [32, 41]], 6, piece)}<Leaves /></Bowl>;
const GRAINS = [[18, 26, 20], [24, 18, 70], [33, 16, 10], [42, 20, 50], [47, 29, 100], [46, 40, 30], [38, 47, 80], [28, 48, 15], [19, 41, 60], [16, 34, 95], [26, 34, 40], [36, 33, 120], [31, 25, 150], [40, 38, 5], [27, 41, 110]];
const rice = (base: string, grain: string, bits: ReactNode) => <Bowl fill={base}><g stroke={grain} strokeWidth="2.200" strokeLinecap="round">{GRAINS.map(([x, y, turn]) => <line key={`${x}-${y}`} x1={x! - 3} x2={x! + 3} y1={y} y2={y} transform={`rotate(${turn} ${x} ${y})`} />)}</g>{bits}<Leaves /></Bowl>;
const egg = <g><ellipse cx="38" cy="29" rx="7.500" ry="6" fill="#FFFFFF" /><circle cx="38" cy="29" r="3.200" fill="#EEB9CF" /></g>;
const dosa = (fill: string) => <Plate><g transform="rotate(-24 32 32)"><rect x="6" y="22" width="52" height="16" rx="8" fill="#D55588" /><rect x="6" y="21" width="52" height="14" rx="7" fill={fill} /><path d="M12 25h38M16 30h30" stroke="#FCF3F7" strokeWidth="1.800" strokeLinecap="round" opacity=".7" /></g><Chutney x={21} y={49} fill="#FFFFFF" /><Chutney x={37} y={51} fill="#D0437C" /></Plate>;
const bun = (filling: string) => <Plate><circle cx="26" cy="30" r="14" fill="#DB6D99" /><circle cx="25" cy="28.500" r="12" fill="#EAACC5" /><path d="M16 38c6 5 15 5 21-1" stroke={filling} strokeWidth="5" strokeLinecap="round" fill="none" /><ellipse cx="21" cy="24" rx="4" ry="2" fill="#F8E1EA" /><Chutney x={46} y={36} fill={filling} /><path d="M41 18c4-3 9 0 8 5" stroke="#D34D83" strokeWidth="3" fill="none" strokeLinecap="round" /></Plate>;
const sweets = (syrup: string, ball: string) => <Bowl fill={syrup}>{dots([[25, 26], [40, 28], [30, 41]], 8, ball)}{dots([[23, 23], [38, 25], [28, 38]], 1.800, '#FFFFFF')}</Bowl>;
const salad = (extra: string) => <Bowl fill="#E79EBC"><g fill="#D75D8E"><ellipse cx="22" cy="24" rx="9" ry="5" transform="rotate(-35 22 24)" /><ellipse cx="42" cy="24" rx="9" ry="5" transform="rotate(30 42 24)" /><ellipse cx="32" cy="45" rx="10" ry="5" /></g>{cubes([[31, 24, 20], [23, 37, 45], [42, 37, 10]], extra, 8)}{dots([[36, 32], [27, 45], [45, 30]], 3.200, '#D1457D')}</Bowl>;
const puris = (dip: string) => <Plate>{dots([[21, 22], [38, 19], [47, 33], [19, 39]], 7.500, '#E082A8')}{dots([[20, 21], [37, 18], [46, 32], [18, 38]], 5.500, '#EEBACF')}{dots([[21, 22], [38, 19], [47, 33], [19, 39]], 2.400, dip)}<Chutney x={34} y={43} fill={dip} /></Plate>;
const pieces = (fill: string, spot: string) => <Plate>{cubes([[24, 25, -8], [40, 27, 12], [31, 42, 4]], fill, 14)}{dots([[22, 23], [27, 28], [38, 25], [43, 30], [29, 40], [34, 45]], 1.900, spot)}</Plate>;

/** The first match decides, so special dishes come before general words. */
const ART: [RegExp, ReactNode][] = [
  [/thali/i, null],
  [/dosa/i, dosa('#E8A1BE')], [/idli/i, <Plate><circle cx="32" cy="32" r="26" fill="#D75D8E" /><path d="M8 32h48" stroke="#E69AB9" strokeWidth="2" /><g fill="#F5D5E2"><circle cx="23" cy="24" r="10.500" /><circle cx="42" cy="25" r="10.500" /></g><g fill="#FFFFFF"><circle cx="22.500" cy="23" r="9.500" /><circle cx="41.500" cy="24" r="9.500" /></g><Chutney x={22} y={44} fill="#FFFEFE" /><circle cx="41" cy="45" r="9" fill="#FAE9F0" /><circle cx="41" cy="45" r="7" fill="#DC749F" /></Plate>],
  [/medu vada/i, <Plate><g fill="none" stroke="#D34F84" strokeWidth="7.500"><circle cx="24" cy="25" r="7.500" /><circle cx="42" cy="32" r="7.500" /></g><g fill="none" stroke="#E492B3" strokeWidth="4"><circle cx="23.500" cy="24" r="7.500" /><circle cx="41.500" cy="31" r="7.500" /></g><Chutney x={26} y={46} fill="#FFFFFF" /></Plate>],
  [/vada pav|dabeli/i, bun('#D0437C')], [/pav bhaji/i, bun('#D65A8C')], [/bhature|paratha/i, <Plate><circle cx="29" cy="29" r="17" fill="#DF7FA6" /><circle cx="28.500" cy="28" r="15.500" fill="#F0C2D5" />{dots([[22, 22], [33, 20], [36, 30], [25, 34], [30, 27]], 2.300, '#D55588')}<rect x="25" y="25" width="8" height="8" rx="1.500" fill="#FFFFFF" transform="rotate(15 29 29)" /><Chutney x={47} y={45} fill="#CB2D6D" /></Plate>],
  [/roll/i, <Plate><g transform="rotate(-35 32 32)">{[20, 37].map((y) => <g key={y}><rect x="11" y={y - 5} width="42" height="12" rx="6" fill="#EEBBD0" /><rect x="11" y={y - 5} width="20" height="12" rx="4" fill="#FFFFFF" /><circle cx="50" cy={y + 1} r="5" fill="#D0437C" /><circle cx="51" cy={y} r="2" fill="#DD77A0" /></g>)}</g></Plate>],
  [/egg (?:biryani|fried)/i, rice('#EFC0D3', '#FFFFFF', egg)], [/lemon rice/i, rice('#F7DEE8', '#FFFFFF', dots([[36, 28], [27, 36]], 2.500, '#D55588'))], [/jeera rice/i, rice('#FFFFFF', '#FFFFFF', dots([[25, 28], [38, 27], [33, 40]], 1.500, '#C4125A'))],
  [/schezwan/i, rice('#D65A8C', '#FBEEF3', cubes([[38, 28, 20], [27, 38, 40]], '#DD77A0', 5))], [/paneer biryani/i, rice('#EAABC5', '#FFFFFF', cubes([[37, 28, 20], [27, 38, 40]], '#FFFFFF', 8))], [/veg dum/i, rice('#EAABC5', '#FFFFFF', <>{cubes([[38, 29, 20]], '#DD77A0', 7)}{cubes([[27, 38, 40]], '#D65A8C', 7)}</>)],
  [/biryani/i, rice('#E69CBA', '#FFFFFF', <><ellipse cx="38" cy="29" rx="7" ry="5" fill="#C6185E" /><ellipse cx="27" cy="38" rx="6" ry="4.500" fill="#CB2D6D" /></>)], [/khichdi|upma/i, rice('#F6DAE6', '#FFFFFF', dots([[36, 28], [27, 36], [39, 40]], 2.500, '#D65A8C'))],
  [/noodles/i, <Bowl fill="#E8A1BE"><g fill="none" stroke="#FAECF2" strokeWidth="2.600" strokeLinecap="round"><path d="M13 26c8-8 14 8 22 0s12-2 15 2" /><path d="M12 33c8-8 14 8 22 0s13-3 18 2" /><path d="M15 41c7-7 12 6 19 0s11-3 14 1" /><path d="M20 19c6-4 10 5 16 0s7-1 9 1" /></g>{cubes([[26, 28, 20], [41, 38, 50]], '#D1457D', 5)}<Leaves /></Bowl>],
  [/jamun/i, sweets('#E8A2BE', '#C4125A')], [/rasmalai/i, sweets('#FFFFFF', '#F7DEE8')], [/custard/i, <Bowl fill="#FCF2F6">{dots([[24, 26], [39, 24]], 5, '#D1457D')}{dots([[33, 37], [22, 40]], 5, '#E187AB')}{dots([[43, 37], [32, 18]], 4, '#CA296A')}</Bowl>],
  [/brownie/i, pieces('#C4125A', '#C92768')], [/chikki/i, pieces('#DB6D99', '#FCF3F7')],
  [/pani puri/i, puris('#D45488')], [/bhel|sprouts/i, <Bowl fill="#F0C3D6">{dots([[22, 24], [31, 20], [41, 25], [45, 35], [36, 34], [25, 34], [20, 42], [31, 44], [41, 44]], 4, '#FFFFFF')}{dots([[27, 28], [38, 39], [35, 27]], 2.600, '#D1457D')}<Leaves /></Bowl>],
  [/salad/i, salad('#FFFFFF')], [/chicken bowl/i, salad('#D34F84')],
  [/fish/i, <Plate><path d="M12 32c7-13 24-13 32 0c-8 13-25 13-32 0z" fill="#E082A8" /><path d="M42 32l11-8v16z" fill="#D55588" /><path d="M24 25l4 14M31 24l4 15" stroke="#C82467" strokeWidth="2.200" strokeLinecap="round" /><circle cx="18.500" cy="30" r="1.700" fill="#C4125A" /><path d="M36 48a9 9 0 0 1 15-5z" fill="#F9E7EF" stroke="#E187AB" strokeWidth="2" /></Plate>],
  [/prawn/i, <Bowl fill="#DA6996"><g fill="none" stroke="#F2CBDB" strokeWidth="6" strokeLinecap="round"><path d="M19 30c0-8 11-9 12-2" /><path d="M35 41c0-8 12-9 12-1" /></g><Leaves /></Bowl>], [/crab/i, curry('#C92668', '#E28BAE', false)],
  [/dal/i, curry('#C4125A', '#C92869', false)], [/chole/i, curry('#C92668', '#E8A4BF', false)], [/manchurian/i, curry('#C4125A', '#CF407A', false)], [/chilli paneer/i, curry('#CA296A', '#FFFFFF')],
  [/kadai paneer/i, curry('#D45488', '#FFFFFF')], [/paneer/i, curry('#E083A9', '#FFFFFF')], [/kung pao/i, curry('#C4125A', '#E8A4BF')], [/butter chicken/i, curry('#E083A9', '#D55588', false)], [/chettinad/i, curry('#C4125A', '#CF407A', false)], [/rogan|mutton/i, curry('#C4125A', '#C4125A', false)],
];

export function DishArt({ name, size = 64 }: { name: string; size?: number }) {
  const found = ART.find(([word]) => word.test(name))?.[1];
  return found === null ? <Thali size={size} /> : <svg className="art" viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">{found ?? curry('#E8A1BE', '#FFFFFF')}</svg>;
}

/** The big plate on the front page is made from the same drawings. */
const ON_PLATE: [string, number, number, number][] = [['Dal Makhani', 160, 34, 92], ['Kadai Paneer', 262, 86, 96], ['Prawn Curry', 278, 200, 88], ['Gulab Jamun', 206, 288, 86], ['Fruit Custard', 96, 284, 82], ['Lemon Rice', 34, 192, 92], ['Sprouts Chaat', 50, 84, 90]];
export function Thali({ size }: { size?: number }) {
  return <svg className={size ? 'art' : 'thali'} viewBox="0 0 400 400" width={size} height={size} aria-hidden="true">
    <circle cx="200" cy="200" r="196" fill="#F4D2E0" /><circle cx="200" cy="200" r="186" fill="#FFFFFF" /><circle cx="200" cy="200" r="176" fill="#FBEFF4" />
    <path d="M96 60A174 174 0 0 1 146 34" fill="none" stroke="#FFFFFF" strokeWidth="7" strokeLinecap="round" />
    {ON_PLATE.map(([name, x, y, s]) => <svg key={name} x={x} y={y} width={s} height={s} viewBox="0 0 64 64">{ART.find(([word]) => word.test(name))![1]}</svg>)}
    <ellipse cx="196" cy="206" rx="60" ry="56" fill="#DF7FA6" /><ellipse cx="194" cy="201" rx="57" ry="52" fill="#F0C2D5" />
    <g fill="#D55588" opacity=".8"><circle cx="168" cy="186" r="7" /><circle cx="205" cy="172" r="6" /><circle cx="222" cy="206" r="8" /><circle cx="184" cy="226" r="7" /><circle cx="194" cy="200" r="5" /></g>
    <path d="M238 236c16 4 22 18 16 34c-12-6-20-18-16-34z" fill="#CB2D6D" /><path d="M238 236c-3-7-8-9-13-8" stroke="#D34D83" strokeWidth="5" fill="none" strokeLinecap="round" />
  </svg>;
}

export const Scooter = () => <svg className="scooter" viewBox="0 0 64 44" width="52" height="36" aria-hidden="true"><rect x="4" y="6" width="22" height="19" rx="3" fill="#EEB9CF" /><path d="M4 15h22" stroke="#C5165D" strokeWidth="3" /><path d="M10 34c0-8 6-9 14-9h12l6-16h7" fill="none" stroke="#C5165D" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" /><path d="M42 12l9 21" stroke="#C5165D" strokeWidth="5" strokeLinecap="round" /><g fill="#C4125A"><circle cx="16" cy="35" r="7" /><circle cx="51" cy="35" r="7" /></g><g fill="#FFFFFF"><circle cx="16" cy="35" r="2.500" /><circle cx="51" cy="35" r="2.500" /></g></svg>;
