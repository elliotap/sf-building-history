import { useId, useState, type FormEvent } from "react"
import { LAST_YEAR } from "../data/eras"
import { addObservation, photoUrl, preparePhoto, removeObservation } from "../data/observations"
import type { LngLat, Observation } from "../data/types"
import styles from "./Observations.module.css"

// Notes that haven't been saved, so selecting another building doesn't lose them.
const drafts = new Map<string, string>()

export interface ObservationsProps {
  observations: Observation[]
  available: boolean
  onAdded: (observation: Observation) => void
  onRemoved: (id: string) => void
}

export default function Observations({
  subject,
  title,
  at,
  observations,
  available,
  onAdded,
  onRemoved,
}: ObservationsProps & { subject: string; title: string; at: LngLat }) {
  const [writing, setWriting] = useState(drafts.has(subject))
  const here = observations.filter((o) => o.subject === subject)
  return (
    <section className={styles.section} aria-label="Observations">
      {here.length > 0 && <h3>Observations</h3>}
      {here.map((o) => (
        <Entry key={o.id} observation={o} onRemoved={onRemoved} />
      ))}
      {!available ? (
        <p className={styles.quiet}>Observations aren’t available right now.</p>
      ) : writing ? (
        <Form
          subject={subject}
          title={title}
          at={at}
          onClose={() => setWriting(false)}
          onAdded={(observation) => {
            onAdded(observation)
            setWriting(false)
          }}
        />
      ) : (
        <button className={styles.primary} onClick={() => setWriting(true)}>
          Add an observation
        </button>
      )}
    </section>
  )
}

function Entry({ observation: o, onRemoved }: { observation: Observation; onRemoved: (id: string) => void }) {
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const remove = () =>
    removeObservation(o.id)
      .then(() => onRemoved(o.id))
      .catch((reason: Error) => setError(reason.message))

  return (
    <article className={styles.entry}>
      {o.hasPhoto && (
        <a href={photoUrl(o.id)} target="_blank" rel="noreferrer">
          <img src={photoUrl(o.id)} alt={`Photo added to ${o.title}`} loading="lazy" />
        </a>
      )}
      {o.year && <h4>{o.year}</h4>}
      {o.comment && <p className={styles.comment}>{o.comment}</p>}
      <p className={styles.quiet}>
        <span>Added {new Date(o.createdAt).toLocaleDateString(undefined, { dateStyle: "medium" })}</span>
        {o.source && (
          <a href={o.source} target="_blank" rel="noreferrer nofollow">
            Source
          </a>
        )}
        {o.mine && !confirming && <button onClick={() => setConfirming(true)}>Remove</button>}
        {confirming && (
          <>
            <button className={styles.danger} onClick={remove}>
              Remove for good
            </button>
            <button onClick={() => setConfirming(false)}>Keep</button>
          </>
        )}
      </p>
      {error && <p role="alert">{error}</p>}
    </article>
  )
}

interface FormProps {
  subject: string
  title: string
  at: LngLat
  onClose: () => void
  onAdded: (observation: Observation) => void
}

function Form({ subject, title, at, onClose, onAdded }: FormProps) {
  const id = useId()
  const [comment, setComment] = useState(drafts.get(subject) ?? "")
  const [photo, setPhoto] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const entered = new FormData(event.currentTarget)
    if (!comment.trim() && !photo) return setError("Write a note or add a photo.")
    setSaving(true)
    setError(null)
    try {
      const form = new FormData()
      const fields = { subject, title, lng: at[0], lat: at[1], comment, year: entered.get("year"), source: entered.get("source") }
      for (const [name, value] of Object.entries(fields)) form.set(name, String(value ?? ""))
      if (photo) form.set("photo", await preparePhoto(photo), "photo.jpg")
      const added = await addObservation(form)
      drafts.delete(subject)
      onAdded(added)
    } catch (reason) {
      setError((reason as Error).message)
      setSaving(false)
    }
  }

  return (
    <form className={styles.form} onSubmit={save}>
      <label htmlFor={`${id}-note`}>What do you know or notice here?</label>
      <textarea
        id={`${id}-note`}
        rows={4}
        maxLength={4000}
        autoFocus
        value={comment}
        onChange={(event) => {
          setComment(event.target.value)
          if (event.target.value.trim()) drafts.set(subject, event.target.value)
          else drafts.delete(subject)
        }}
      />
      <label htmlFor={`${id}-photo`}>Photo (optional)</label>
      <input id={`${id}-photo`} type="file" accept="image/*" onChange={(event) => setPhoto(event.target.files?.[0] ?? null)} />
      <label htmlFor={`${id}-year`}>Year it describes (optional)</label>
      <input id={`${id}-year`} name="year" type="number" min={1776} max={LAST_YEAR} inputMode="numeric" />
      <label htmlFor={`${id}-source`}>Link to a source (optional)</label>
      <input id={`${id}-source`} name="source" type="url" placeholder="https://" maxLength={2000} />
      {error && <p role="alert">{error}</p>}
      <div className={styles.buttons}>
        <button className={styles.primary} disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          className={styles.secondary}
          onClick={() => {
            drafts.delete(subject)
            onClose()
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  )
}
