// Invented conversation shared by the desktop scene and the thread render test.
const columns = Array.from({ length: 12 }, (_, i) => `GardenBed${i + 1}`)
const tableRow = (cells: string[]) => `| ${cells.join(' | ')} |`

export const wideUrl = `https://example.com/garden/${'seedling-'.repeat(24)}`
export const wideToken = '0123456789'.repeat(40)
export const wideCode = `garden log --bed 2 --note "${'sowed peas, '.repeat(20)}"`
export const wideSubject = `Garden plan for demo-host: ${'WEST MEADOW PLANTING AND WATERING CHECKLIST. '.repeat(3).trim()}`

export const wideMessages = [
  { direction: 'in', text: wideUrl },
  { direction: 'out', text: wideToken },
  { direction: 'out', text: [
    tableRow(columns),
    tableRow(columns.map(() => '---')),
    tableRow(columns.map(() => 'Peas')),
    '',
    '```sh',
    wideCode,
    '```',
  ].join('\n') },
] as const
