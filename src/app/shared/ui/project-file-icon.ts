import { Component, input } from '@angular/core';
@Component({
  selector: 'app-project-file-icon',
  host: { style: 'display: contents', 'aria-hidden': 'true' },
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
      @if (kind() === 'save') {
        <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12l4 4v12a2 2 0 0 1-2 2Z" />
        <path d="M7 3v6h10V3M7 21v-8h10v8" />
      } @else {
        <path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
      }
    </svg>
  `,
})
export class ProjectFileIcon {
  readonly kind = input.required<'save' | 'load'>();
}
