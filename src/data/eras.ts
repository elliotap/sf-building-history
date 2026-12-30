export interface Era {
  id: string
  label: string
  from: number
  to: number
  color: string
}

export const FIRST_YEAR = 1850
export const LAST_YEAR = new Date().getFullYear()

// One hue, darkest for the oldest, so age reads directly off the map. The middle
// shade approximates the Golden Gate Bridge's International Orange (opened 1937).
export const ERAS: Era[] = [
  { id: "early", label: "Before the 1906 earthquake", from: 0, to: 1905, color: "#541413" },
  { id: "rebuilding", label: "1906–1929", from: 1906, to: 1929, color: "#8b1e1b" },
  { id: "interwar", label: "1930–1945", from: 1930, to: 1945, color: "#c0362c" },
  { id: "postwar", label: "1946–1979", from: 1946, to: 1979, color: "#e06741" },
  { id: "recent", label: "1980 to today", from: 1980, to: 9999, color: "#f19c74" },
]

export const UNDATED_COLOR = "#c3c9cf"

export const eraOf = (year: number) => ERAS.find((era) => year >= era.from && year <= era.to)!
