import { Component, inject } from '@angular/core';
import { AudioWorkspace } from './audio-workspace';

@Component({
  selector: 'section[app-input-effects]',
  templateUrl: './input-effects.html',
})
export class InputEffects {
  readonly workspace = inject(AudioWorkspace);
}
