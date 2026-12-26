// Haruki: the bone matrices of every skeleton in one float texture, so that skinned draws of different meshes share it and
// a new pose is one upload. The texture's data is in the node memory, where the C kernel writes the matrices.
// A row holds BONES_PER_ROW matrices of 4 texels; a skeleton's matrices follow each other from its first bone on
// (materials/official/unityGlesProgram.ts reads them with harukiFirstBone). Particles and ribbons have their records
// here too (materials/official/records.ts), counted in matrices as well.

import { DataTexture, FloatType, RGBAFormat } from 'three';
import { allocate, memory, release } from './nodeStore.js';

export const BONES_PER_ROW = 256;
const ROW = BONES_PER_ROW * 16;
// Places are handed out in pieces of PIECE bones.
const PIECE = 32;
// Unchanged rows between two changed ones that are sent along: cheaper than another call.
const NEAR = 4;

class BoneAtlas {

	constructor() {

		this.rows = 0;
		this.at = 0;
		this.data = null;
		this.texture = null;
		this.pieces = new Uint8Array( 0 );
		// The rows with new matrices, and whether there are any.
		this.rowsChanged = new Uint8Array( 0 );
		this.changed = false;
		// Told when the matrices move.
		this.held = new Set();

	}

	// Room for n matrices; moved( place ) is called when they move. Returns { first, count, matrices }.
	take( n, moved ) {

		const count = Math.max( 1, Math.ceil( n / PIECE ) );
		let first = this.find( count );

		while ( first < 0 ) {

			this.grow();
			first = this.find( count );

		}

		this.pieces.fill( 1, first, first + count );
		const place = { first: first * PIECE, count, moved, matrices: null };
		this.view( place );
		this.held.add( place );
		return place;

	}

	free( place ) {

		this.pieces.fill( 0, place.first / PIECE, place.first / PIECE + place.count );
		this.held.delete( place );

	}

	// n: how many of its matrices are new, from the first on.
	touch( { first, count }, n = count * PIECE ) {

		this.rowsChanged.fill( 1, Math.floor( first / BONES_PER_ROW ), Math.floor( ( first + n - 1 ) / BONES_PER_ROW ) + 1 );
		this.changed = true;

	}

	// Calls send( from, rows ) for the changed rows.
	send( send ) {

		const { rowsChanged, rows } = this;
		this.changed = false;

		for ( let from = rowsChanged.indexOf( 1 ); from >= 0; ) {

			let last = from, next = rowsChanged.indexOf( 1, from + 1 );
			for ( ; next >= 0 && next - last <= NEAR; next = rowsChanged.indexOf( 1, next + 1 ) ) last = next;
			send( from, last + 1 - from );
			from = next;

		}

		rowsChanged.fill( 0, 0, rows );

	}

	view( place ) {

		place.matrices = this.data.subarray( place.first * 16, ( place.first + place.count * PIECE ) * 16 );

	}

	find( count ) {

		for ( let i = 0, run = 0; i < this.pieces.length; i ++ ) {

			run = this.pieces[ i ] === 0 ? run + 1 : 0;
			if ( run === count ) return i + 1 - count;

		}

		return - 1;

	}

	// At least so many rows, before anything is drawn: a texture that grows during a song is made and sent anew.
	reserve( rows ) {

		if ( this.rows < rows ) this.grow( rows );

	}

	grow( rows = Math.max( 16, this.rows * 2 ) ) {

		const old = { at: this.at, data: this.data, texture: this.texture, pieces: this.pieces };
		this.rows = rows;
		this.at = allocate( this.rows * ROW * 4 );
		this.data = new Float32Array( memory.buffer, this.at, this.rows * ROW ).fill( 0 );
		this.pieces = new Uint8Array( this.rows * BONES_PER_ROW / PIECE );
		this.pieces.set( old.pieces );
		// A new texture is sent whole.
		this.rowsChanged = new Uint8Array( this.rows );
		this.texture = new DataTexture( this.data, BONES_PER_ROW * 4, this.rows, RGBAFormat, FloatType );
		this.texture.needsUpdate = true;

		if ( old.data !== null ) {

			this.data.set( old.data );
			old.texture.dispose();
			release( old.at, old.data.byteLength );

		}

		for ( const place of this.held ) {

			this.view( place );
			place.moved( place );

		}

	}

}

export const boneAtlas = new BoneAtlas();
