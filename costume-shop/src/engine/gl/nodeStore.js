// Haruki: the transforms and matrices of scene nodes in one WebAssembly memory, where the C kernels
// (src/engine/wasm/engine.c) read and write them in place.
//
// Every node that sceneOrder.js meets has a slot: its transform when its matrices were last computed (trs), the version
// of its world matrix, the version of the parent's world matrix it was multiplied with, and its local and world matrix.
// The nodes of prefabs (storeTransform) have no other copy of them: position, quaternion, scale and the elements of
// matrix and matrixWorld are views of the slot. Writing a different value to a transform voids the recorded parent
// version. Of other nodes the slot holds a copy, brought up to date when their matrices are computed.

import { Euler, Object3D, Quaternion, Vector3 } from 'three';
import { engineWasm, engineWasmPlain } from '../wasm/engineWasm.js';
import { instantiate, withoutData, withSharedMemory } from '../wasm/module.js';

const inWorker = typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope;
const CAPACITY = inWorker ? 1 << 13 : 1 << 16;

export const TRS = 12;

// Two copies of the engine on one three.js (two bundles, a reloaded module) share one store: the prototypes' methods are
// those of the last copy, and what they compute must be seen by both. An engine with another kernel gets its own.
const KEY = Symbol.for( 'haruki.nodeStore' );
const first = Object3D[ KEY ]?.wasm !== engineWasm;
if ( first ) Object3D[ KEY ] = { wasm: engineWasm, heapTop: 0, slotCount: 1 };
const store = Object3D[ KEY ];
const shared = ( name, make ) => store[ name ] ??= make();

// Kernel jobs run beside the main thread where the page may share its memory: it is cross-origin isolated (COOP and COEP
// headers) and has a core to spare.
const mayShare = ! inWorker && globalThis.crossOriginIsolated === true && globalThis.navigator?.hardwareConcurrency > 1 &&
	! /[?&]threads=1(?:&|$)/.test( globalThis.location?.search ?? '' );

export const memory = shared( 'memory', () => reserve( inWorker ? 1024 : 4096 ) );

// The memory never grows, so views of it stay valid. The largest shows use about 50 MB; a device that cannot reserve
// this many pages gets half as many.
function reserve( pages ) {

	if ( mayShare ) try {

		return new WebAssembly.Memory( { initial: pages, maximum: pages, shared: true } );

	} catch { /* Helpers are not worth a failure. */ }

	try {

		return new WebAssembly.Memory( { initial: pages, maximum: pages } );

	} catch ( error ) {

		if ( pages <= 1024 ) throw error;
		return reserve( pages / 2 );

	}

}

const decode = text => Uint8Array.from( atob( text ), c => c.charCodeAt( 0 ) );
export const isShared = typeof SharedArrayBuffer === 'function' && memory.buffer instanceof SharedArrayBuffer;
const binary = shared( 'binary', () => {

	const simd = decode( engineWasm ), bytes = WebAssembly.validate( simd ) ? simd : decode( engineWasmPlain );
	return isShared ? withSharedMemory( bytes ) : bytes;

} );
export const kernel = shared( 'kernel', () => instantiate( new WebAssembly.Module( binary ), memory ) );

// The module for another thread. Without its data: that is in the memory already, and the main thread has changed it.
export const moduleForHelpers = () => new WebAssembly.Module( withoutData( binary ) );

// The heap: blocks of 2^k bytes, freed ones kept per size. Blocks above LARGE are whole pages from a free stretch.
const LARGE = 1 << 19, PAGE = 1 << 16;
if ( first ) store.heapTop = ( kernel.__heap_base.value + 63 ) & ~ 63;
const freeBlocks = shared( 'freeBlocks', () => Array.from( { length: 32 }, () => [] ) );
// Ordered by address, no two touching.
const stretches = shared( 'stretches', () => [] );

function fromHeap( size ) {

	const at = store.heapTop;
	store.heapTop += size;
	if ( store.heapTop > memory.buffer.byteLength ) throw new RangeError( 'The node memory is full.' );
	return at;

}

function allocateLarge( size ) {

	const k = stretches.findIndex( stretch => stretch.size >= size );
	if ( k < 0 ) return fromHeap( size );
	const stretch = stretches[ k ], { at } = stretch;
	stretch.at += size;
	stretch.size -= size;
	if ( stretch.size === 0 ) stretches.splice( k, 1 );
	return at;

}

function releaseLarge( at, size ) {

	let k = stretches.findIndex( stretch => stretch.at > at );
	if ( k < 0 ) k = stretches.length;
	const before = stretches[ k - 1 ], after = stretches[ k ];
	const joined = before !== undefined && before.at + before.size === at ? before : { at, size: 0 };
	if ( joined !== before ) stretches.splice( k, 0, joined );
	joined.size += size;

	if ( after !== undefined && joined.at + joined.size === after.at ) {

		joined.size += after.size;
		stretches.splice( stretches.indexOf( after ), 1 );

	}

}

export function allocate( bytes ) {

	if ( bytes > LARGE ) return allocateLarge( Math.ceil( bytes / PAGE ) * PAGE );
	const size = 32 - Math.clz32( Math.max( bytes, 64 ) - 1 );
	return freeBlocks[ size ].pop() ?? fromHeap( 1 << size );

}

export function release( at, bytes ) {

	if ( bytes > LARGE ) releaseLarge( at, Math.ceil( bytes / PAGE ) * PAGE );
	else freeBlocks[ 32 - Math.clz32( Math.max( bytes, 64 ) - 1 ) ].push( at );

}

const doubles = ( name, count ) => shared( name, () => new Float64Array( memory.buffer, allocate( count * 8 ), count ) );

export const trs = doubles( 'trs', CAPACITY * TRS );
// Per slot the version of the world matrix and the version of the parent's it was made from.
export const versions = doubles( 'versions', CAPACITY * 2 );
export const locals = doubles( 'locals', CAPACITY * 16 );
export const worlds = doubles( 'worlds', CAPACITY * 16 );
// The version counter. Slot 0 is no node: the parent of roots, with an identity world matrix.
export const counter = doubles( 'counter', 1 );
// Whether each node is visible, by itself.
export const shown = shared( 'shown', () => new Uint8Array( memory.buffer, allocate( CAPACITY ), CAPACITY ) );
// What leaves a node's own draws out of a render call (draw.c draw_project): 0 nothing, 1 it has none, or an address.
export const limits = shared( 'limits', () => new Int32Array( memory.buffer, allocate( 4 * CAPACITY ), CAPACITY ) );

if ( first ) kernel.node_memory( trs.byteOffset, versions.byteOffset, locals.byteOffset, worlds.byteOffset, counter.byteOffset, shown.byteOffset );

// Object3D.visible, with a copy in the node's slot. The constructor's assignment ends here too. The node knows the memory
// (_shown), so every copy of the engine on the same three.js can use the same accessor.
if ( ! Object.hasOwn( Object3D.prototype, 'visible' ) ) Object.defineProperty( Object3D.prototype, 'visible', {
	get() { return this._visible; },
	set( value ) {

		this._visible = value;
		if ( this._slot !== undefined ) this._shown[ this._slot ] = value === false ? 0 : 1;

	}
} );
for ( let k = 0; k < 16; k += 5 ) worlds[ k ] = 1;

const slotOf = shared( 'slotOf', () => new WeakMap() );
const freeSlots = shared( 'freeSlots', () => [] );
const nodesGone = shared( 'nodesGone', () => new FinalizationRegistry( slot => freeSlots.push( slot ) ) );

// A node's slot; a new one holds NaN, which equals nothing.
export function slot( node ) {

	let at = slotOf.get( node );
	if ( at === undefined ) {

		at = freeSlots.length > 0 ? freeSlots.pop() : store.slotCount ++;
		if ( at >= CAPACITY ) throw new RangeError( 'The node memory is full.' );
		trs.fill( NaN, at * TRS, ( at + 1 ) * TRS );
		versions[ 2 * at ] = 0;
		versions[ 2 * at + 1 ] = - 1;
		limits[ at ] = 0;
		worlds.set( node.matrixWorld.elements, at * 16 );
		slotOf.set( node, at );
		const { visible } = node;
		// A node older than this module.
		if ( Object.hasOwn( node, 'visible' ) ) delete node.visible;
		node._slot = at;
		node._shown = shown;
		node.visible = visible;
		nodesGone.register( node, at );

	}

	return at;

}

// One number of a node's transform. An object of the node keeps the node (owner), and with it the slot.
function stored( k ) {

	return {
		get() { return trs[ this._at + k ]; },
		set( value ) {

			const at = this._at + k;
			if ( trs[ at ] !== value ) versions[ this._parentVersion ] = - 1;
			trs[ at ] = value;

		}
	};

}

function StoredVector3( owner, at, slot, value ) {

	this._owner = owner;
	this._at = at;
	this._parentVersion = 2 * slot + 1;
	this.set( value.x, value.y, value.z );

}

StoredVector3.prototype = Object.create( Vector3.prototype, { x: stored( 0 ), y: stored( 1 ), z: stored( 2 ), constructor: { value: Vector3 } } );

function StoredQuaternion( owner, at, slot, value ) {

	this._owner = owner;
	this._at = at;
	this._parentVersion = 2 * slot + 1;
	this._onChangeCallback = value._onChangeCallback;
	this._x = value._x; this._y = value._y; this._z = value._z; this._w = value._w;

}

StoredQuaternion.prototype = Object.create( Quaternion.prototype, { _x: stored( 0 ), _y: stored( 1 ), _z: stored( 2 ), _w: stored( 3 ),
	isQuaternion: { value: true }, constructor: { value: Quaternion } } );

// Object3D.rotation of a stored node: the angles are worked out when they are read, not on every quaternion change.
const angles = new Euler();
const angle = key => ( {
	get() { this._follow(); return this[ key ]; },
	set( value ) { this._follow(); this[ key ] = value; }
} );

function StoredEuler( at, value ) {

	this._at = at;
	this._order = value._order;
	this._a = value._x; this._b = value._y; this._c = value._z;
	this._qx = NaN; this._qy = NaN; this._qz = NaN; this._qw = NaN;
	this._onChangeCallback = value._onChangeCallback;

}

StoredEuler.prototype = Object.create( Euler.prototype, {
	_x: angle( '_a' ), _y: angle( '_b' ), _z: angle( '_c' ), isEuler: { value: true }, constructor: { value: Euler },
	_seen: { value() { const at = this._at; this._qx = trs[ at ]; this._qy = trs[ at + 1 ]; this._qz = trs[ at + 2 ]; this._qw = trs[ at + 3 ]; } },
	_follow: { value() {

		const at = this._at;
		if ( trs[ at ] === this._qx && trs[ at + 1 ] === this._qy && trs[ at + 2 ] === this._qz && trs[ at + 3 ] === this._qw ) return;
		this._seen();
		angles.setFromQuaternion( turn.set( this._qx, this._qy, this._qz, this._qw ), this._order, false );
		this._a = angles._x; this._b = angles._y; this._c = angles._z;

	} }
} );

const turn = new Quaternion();
const storedNodes = shared( 'storedNodes', () => new WeakSet() ), fixedNodes = shared( 'fixedNodes', () => new WeakSet() );
const heldNodes = shared( 'heldNodes', () => new WeakSet() );

function storeMatrices( node, at ) {

	for ( const [ matrix, values ] of [ [ node.matrix, locals ], [ node.matrixWorld, worlds ] ] ) {

		const elements = values.subarray( at * 16, at * 16 + 16 );
		elements.set( matrix.elements );
		matrix.elements = elements;
		matrix.harukiNode = node;

	}

}

// Moves a new node's transform and matrices into its slot. Call it before anything keeps the node's position,
// quaternion, rotation or scale object. The node's matrixAutoUpdate and matrixWorldAutoUpdate stay on.
export function storeTransform( node ) {

	const at = slot( node ), o = at * TRS, { position, quaternion, scale } = node;
	const define = ( name, value ) => Object.defineProperty( node, name, { configurable: true, enumerable: true, value } );
	const turned = new StoredQuaternion( node, o, at, quaternion );
	const rotation = new StoredEuler( o, node.rotation );
	rotation._seen();
	define( 'position', new StoredVector3( node, o + 4, at, position ) );
	define( 'scale', new StoredVector3( node, o + 7, at, scale ) );
	define( 'quaternion', turned );
	define( 'rotation', rotation );
	// Object3D's own link; the way back is _follow.
	turned._onChange( () => {} );
	rotation._onChange( () => { turned.setFromEuler( rotation, false ); rotation._seen(); } );
	storeMatrices( node, at );
	storedNodes.add( node );
	return node;

}

export function isStored( node ) {

	return storedNodes.has( node );

}

// Turns matrixAutoUpdate off for a new node whose local matrix stays as it is.
export function fixMatrix( node ) {

	node.matrixAutoUpdate = false;
	storeMatrices( node, slot( node ) );
	fixedNodes.add( node );
	return node;

}

// Keeps the world matrix of a new node as it is, whatever its parent does.
export function fixWorldMatrix( node ) {

	node.matrixAutoUpdate = false;
	node.matrixWorldAutoUpdate = false;
	storeMatrices( node, slot( node ) );
	heldNodes.add( node );
	return node;

}

// The kernels treat a node as (node_walk): 0 not at all, 1 stored, 2 fixed, 3 fixed in the world.
const baseUpdateMatrix = Object3D.prototype.updateMatrix;

export function kindOfNode( node ) {

	if ( node.matrixWorldAutoUpdate !== true ) return node.matrixAutoUpdate === false && heldNodes.has( node ) ? 3 : 0;
	if ( node.updateMatrix !== baseUpdateMatrix ) return 0;
	return node.matrixAutoUpdate ? storedNodes.has( node ) ? 1 : 0 : fixedNodes.has( node ) ? 2 : 0;

}
