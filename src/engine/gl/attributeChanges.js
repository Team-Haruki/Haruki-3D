// Haruki: how often any geometry's attributes were replaced or marked for upload, so that the renderer looks through a
// geometry again only after a change; and how often an attribute or an index was replaced.

import { BufferAttribute, BufferGeometry, InterleavedBuffer } from 'three';

// Kept with three.js itself: a second copy of the engine must see the same changes.
const first = BufferGeometry.prototype.harukiChanges === undefined;
if ( first ) BufferGeometry.prototype.harukiChanges = { count: 0, shapes: 0 };
const changes = BufferGeometry.prototype.harukiChanges;

export function attributeChanges() {

	return changes.count;

}

export function attributeShapes() {

	return changes.shapes;

}

if ( first ) for ( const { prototype } of [ BufferAttribute, InterleavedBuffer ] ) {

	Object.defineProperty( prototype, 'needsUpdate', { configurable: true, set( value ) {

		if ( value === true ) { this.version ++; changes.count ++; }

	} } );

}

if ( first ) for ( const name of [ 'setAttribute', 'deleteAttribute', 'setIndex' ] ) {

	const base = BufferGeometry.prototype[ name ];
	BufferGeometry.prototype[ name ] = function ( ...values ) {

		changes.count ++;
		changes.shapes ++;
		return base.apply( this, values );

	};

}
