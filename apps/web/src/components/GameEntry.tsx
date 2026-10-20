import './GameEntry.css'
import { ClubDeck } from './ClubVisuals'

export type GameMode = 'zhajinhua' | 'texas-holdem'

interface GameModePickerProps {
  selected: GameMode
  onSelect: (game: GameMode) => void
}

export function GameModePicker({ selected, onSelect }: GameModePickerProps) {
  return <div className="game-mode-picker" role="group" aria-label="选择游戏">
    <button type="button" className="game-mode-entry" aria-pressed={selected === 'zhajinhua'} onClick={() => onSelect('zhajinhua')}>
      <ClubDeck />
      <span className="game-mode-name">炸金花</span>
      <span className="game-mode-caption">朋友局 · 2–6 人</span>
    </button>
    <button type="button" className="game-mode-entry" aria-pressed={selected === 'texas-holdem'} onClick={() => onSelect('texas-holdem')}>
      <ClubDeck variant="holdem" />
      <span className="game-mode-name">德州扑克</span>
      <span className="game-mode-caption">无限注 · 2–6 人</span>
    </button>
  </div>
}

