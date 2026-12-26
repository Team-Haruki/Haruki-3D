// Haruki: the projection of the render call that collects its draws, for the bounds that leave some out (DrawBounds).

import { allocate, memory } from './nodeStore.js';

const at = allocate( 128 ), values = new Float64Array( memory.buffer, at, 16 );
export const clip = { at, id: 0 };

export function setClip( projScreenMatrix ) {

	values.set( projScreenMatrix.elements );
	clip.id ++;

}
