import { useState } from 'react';
import { libraryUpload } from '../music/libraryApi';
import { ShareButton } from '../share/ShareButton';
import { paths } from '../router';
import type { RenderedFile } from './exportWav';

const MAX_BYTES = 40 << 20; // the server's limit (library.go)

/** Turns a rendered mix into a link. It goes into the shared library, so say so before anything leaves the device. */
export function ShareSong({ file }: { file: RenderedFile }) {
  const [title, setTitle] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [id, setId] = useState('');
  const [err, setErr] = useState('');

  if (file.blob.size > MAX_BYTES) return <p className="sp-sub">Too long to share: the limit is 40 MB. Use fewer repeats or 16-bit.</p>;
  if (id)
    return (
      <p className="sp-sub" role="status">
        Shared. <ShareButton path={paths.song(id)} title={title} text="A song made in Starship Studio" label="Copy or send the link" className="sp-btn small inline-flex items-center gap-2" />
      </p>
    );

  const upload = async () => {
    setBusy(true);
    setErr('');
    try {
      const song = await libraryUpload(new File([file.blob], file.name, { type: 'audio/wav' }), title.trim(), '');
      setId(song.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'The upload failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <fieldset className="sp-xset">
      <legend>Share as a link</legend>
      <label className="sp-field">
        Song title
        <input type="text" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="sp-check">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        I have the right to share this, including any voices in it. Every signed-in player will be able to find and play it.
      </label>
      <button type="button" className="sp-btn small" disabled={!agreed || !title.trim() || busy} onClick={() => void upload()}>
        {busy ? 'Uploading…' : 'Share the song'}
      </button>
      {err && <p className="sp-err" role="alert">{err}</p>}
    </fieldset>
  );
}
