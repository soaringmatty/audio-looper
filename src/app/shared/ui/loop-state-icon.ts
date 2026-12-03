import { Component, input } from '@angular/core';
@Component({
  selector: 'span[app-loop-state-icon]',
  host: { class: 'loop-icon', 'aria-hidden': 'true' },
  template: `
    <svg
      class="ui-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      @if (state() === 'empty' || state() === 'armed' || state() === 'recording') {
        <circle cx="12" cy="12" r="5" fill="currentColor" stroke="none" />
      } @else if (state() === 'overdub') {
        <circle cx="12" cy="12" r="8" />
        <path d="M8 12h8M12 8v8" />
      } @else {
        <path d="m8 4 12 8-12 8Z" fill="currentColor" stroke="none" />
      }
    </svg>
  `,
})
export class LoopStateIcon {
  readonly state = input.required<string>();
}
