export interface Era {
  id: string
  label: string
  from: number
  to: number
  color: string
}

export const FIRST_YEAR = 1850
export const LAST_YEAR = new Date().getFullYear()

// One hue, darkest for the oldest, so age reads directly off the map.
export const ERAS: Era[] = [
  { id: "early", label: "Before the 1906 earthquake", from: 0, to: 1905, color: "#5c1a1b" },
  { id: "rebuilding", label: "1906–1929", from: 1906, to: 1929, color: "#8f2f22" },
  { id: "interwar", label: "1930–1945", from: 1930, to: 1945, color: "#bf4d2c" },
  { id: "postwar", label: "1946–1979", from: 1946, to: 1979, color: "#db7a4a" },
  { id: "recent", label: "1980 to today", from: 1980, to: 9999, color: "#e9a67c" },
]

export const UNDATED_COLOR = "#c3c9cf"

export const eraOf = (year: number) => ERAS.find((era) => year >= era.from && year <= era.to)!
