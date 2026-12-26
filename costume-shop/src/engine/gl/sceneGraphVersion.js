// Haruki: a counter of scene graph changes. Object3D add, remove and attach (clear and removeFromParent go through
// remove) bump it, so caches of node order or ancestor chains can tell when to rebuild.

import { Object3D } from 'three';

let version = 0;

const proto = Object3D.prototype;

for ( const name of [ 'add', 'remove', 'attach' ] ) {

	const original = proto[ name ];
	proto[ name ] = function () {

		version ++;
		return original.apply( this, arguments );

	};

}

export function sceneGraphVersion() {

	return version;

}

// Children that take each other's place (the casts of a show) come back in the arrangements they had before. What was
// made for an arrangement holds again with it, as long as nothing else of the graph changed (others).
export const swaps = { others: 0, place: null, arrangement: null };
let swapped = 0, arrangements = [];

export function otherChanges() {

	return version - swapped;

}

export function swapChildren( parent, leaving, coming ) {

	const before = version, own = leaving.every( node => node.parent === parent ) && coming.every( node => node.parent === null || leaving.includes( node ) );
	for ( const node of leaving ) node.removeFromParent();
	for ( const node of coming ) parent.add( node );
	if ( ! own ) return;
	if ( swaps.place !== parent || swaps.others !== before - swapped ) arrangements = [];
	swapped += version - before;
	swaps.place = parent;
	swaps.others = otherChanges();
	const { children } = parent;
	swaps.arrangement = arrangements.find( list => list.length === children.length && list.every( ( node, i ) => node === children[ i ] ) ) ?? null;
	if ( swaps.arrangement === null ) arrangements.push( swaps.arrangement = children.slice() );

}
