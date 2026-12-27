import { useState } from "react"
import { picturePage, pictureUrl, type HistoryRecord } from "../data/records"
import styles from "./History.module.css"

const FEW_PICTURES = 8
const FEW_RECORDS = 5

/** Historical photos and drawings, as strips to scroll through. */
export function Pictures({ records }: { records: HistoryRecord[] }) {
  const pictures = records.filter((r) => r.pictures)
  // Single pictures from different people read better as one strip.
  const singles = pictures.filter((r) => r.pictures!.length === 1)
  const sets = pictures.filter((r) => r.pictures!.length > 1)
  return (
    <>
      {sets.map((set) => (
        <Strip key={set.title} title={set.title} detail={describe(set)} pictures={set.pictures!} />
      ))}
      {singles.length > 0 && (
        <Strip
          title={singles.length > 1 ? "Historical pictures" : "Historical picture"}
          detail={singles.length > 1 ? "Wikimedia Commons" : describe(singles[0])}
          pictures={singles.map((r) => ({ file: r.pictures![0].file, caption: r.pictures![0].caption ?? [r.title, r.year, r.note].filter(Boolean).join(", ") }))}
        />
      )}
    </>
  )
}

/** Survey cards, reports and listings, linked to the archives that keep them. */
export function Records({ records, failed }: { records: HistoryRecord[]; failed: boolean }) {
  const [all, setAll] = useState(false)
  const rest = records.filter((r) => !r.pictures)
  if (failed) return <p className={styles.quiet}>The historical records didn’t load.</p>
  if (!rest.length) return null
  return (
    <section className={styles.history} aria-label="Records">
      <h3>Records</h3>
      <ul className={styles.list}>
        {(all ? rest : rest.slice(0, FEW_RECORDS)).map((r) => (
          <li key={`${r.title} ${r.url}`}>
            {r.url ? (
              <a href={r.url} target="_blank" rel="noreferrer">
                {r.title}
              </a>
            ) : (
              <span>{r.title}</span>
            )}
            {r.note && <p>{r.note}</p>}
            <p>{describe({ ...r, note: undefined })}</p>
          </li>
        ))}
      </ul>
      {rest.length > FEW_RECORDS && !all && (
        <button className={styles.more} onClick={() => setAll(true)}>
          Show all {rest.length} records
        </button>
      )}
    </section>
  )
}

function describe({ note, year, source, before }: HistoryRecord) {
  const earlier = before && (note ? `Shows the earlier building here: ${note}` : "About an earlier building here")
  return [earlier || note, source, year].filter(Boolean).join(", ")
}

function Strip({ title, detail, pictures }: { title: string; detail: string; pictures: { file: string; caption?: string }[] }) {
  const [all, setAll] = useState(false)
  const shown = all ? pictures : pictures.slice(0, FEW_PICTURES)
  return (
    <div className={styles.set}>
      <h4>
        {title}
        {pictures.length > 1 && ` (${pictures.length})`}
      </h4>
      <p>{detail}</p>
      <ul className={styles.strip} tabIndex={0} aria-label={title}>
        {shown.map(({ file, caption }) => (
          <li key={file}>
            <a href={picturePage(file)} target="_blank" rel="noreferrer" title={caption}>
              <img src={pictureUrl(file, pictures.length > 1 ? 330 : 500)} alt={caption ?? title} loading="lazy" />
            </a>
          </li>
        ))}
        {pictures.length > shown.length && (
          <li>
            <button className={styles.rest} onClick={() => setAll(true)}>
              {pictures.length - shown.length} more
            </button>
          </li>
        )}
      </ul>
    </div>
  )
}
