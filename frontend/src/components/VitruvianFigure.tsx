import drawing from '../assets/vitruvian.webp'

/** The app's background: Leonardo da Vinci's Vitruvian Man (about 1490, Gallerie
 *  dell'Accademia, Venice), the study of the proportions of the body in a circle
 *  and a square. The drawing is in the public domain; the file is made from Luc
 *  Viatour's photograph of the sheet on Wikimedia Commons
 *  (File:Da_Vinci_Vitruve_Luc_Viatour.jpg), with the paper taken out so that
 *  only the ink remains, on a clear background, and without the handwriting
 *  above and below the figure.
 *
 *  It is decoration: hidden from screen readers, and it is loaded after the
 *  page, which never waits for it. */
export default function VitruvianFigure({ className = '' }: { className?: string }) {
  return <img src={drawing} alt="" aria-hidden="true" width={1155} height={1200} decoding="async" draggable={false} className={`select-none ${className}`} />
}
