// Haruki: the scene graph in depth-first order, for WebGLRenderer.render's per-call scene walks, and world matrices that
// are computed only when they change.
//
// Object3D.updateMatrixWorld, Object3D.updateWorldMatrix and the renderer's projectObject recurse through every node on
// every call. Here each root keeps its nodes in the same depth-first order with each node's parent and subtree end,
// rebuilt only after the graph changes (sceneGraphVersion) or the matrix methods are replaced.
//
// A node whose transform is unchanged and whose parent's world matrix has the version it was multiplied with would get
// the same matrices again, so it is skipped, whoever asks: a scene walk, getWorldPosition, an effect's own refresh. A
// new world matrix gets a new version, which is how the children see it. The arithmetic is that of Matrix4.compose and
// Matrix4.multiplyMatrices, so every matrix gets the same bits. Both methods are replaced on Object3D.prototype;
// subclasses that extend them (Camera, SkinnedMesh) keep their own on top.
//
// Transforms, versions and matrices live in nodeStore.js. The nodes stored there are walked by its C kernel
// (src/engine/wasm/nodes.c); the few others (groups, cameras, lights, matrices set by hand) are handled here.

import { Object3D, SkinnedMesh, AttachedBindMode, DetachedBindMode } from 'three';
import { otherChanges, sceneGraphVersion, swaps } from './sceneGraphVersion.js';
import { boneAtlas } from './boneAtlas.js';
import { TRS, allocate, counter, fixMatrix, kernel, kindOfNode, limits, memory, release, shown, slot, storeTransform, trs, versions, locals as storedLocals, worlds as storedWorlds } from './nodeStore.js';
import { clip } from './clip.js';

export { fixMatrix, storeTransform };

const proto = Object3D.prototype;
const baseUpdateMatrix = proto.updateMatrix;
const skinnedUpdateMatrixWorld = SkinnedMesh.prototype.updateMatrixWorld;

// Matrix4.compose( position, quaternion, scale ) into te, and the transform into the record.
function composeLocal( te, position, quaternion, scale, o ) {

	const x = quaternion._x, y = quaternion._y, z = quaternion._z, w = quaternion._w;
	const px = position.x, py = position.y, pz = position.z;
	const sx = scale.x, sy = scale.y, sz = scale.z;
	trs[ o ] = x; trs[ o + 1 ] = y; trs[ o + 2 ] = z; trs[ o + 3 ] = w;
	trs[ o + 4 ] = px; trs[ o + 5 ] = py; trs[ o + 6 ] = pz;
	trs[ o + 7 ] = sx; trs[ o + 8 ] = sy; trs[ o + 9 ] = sz;

	const x2 = x + x,	y2 = y + y, z2 = z + z;
	const xx = x * x2, xy = x * y2, xz = x * z2;
	const yy = y * y2, yz = y * z2, zz = z * z2;
	const wx = w * x2, wy = w * y2, wz = w * z2;

	te[ 0 ] = ( 1 - ( yy + zz ) ) * sx;
	te[ 1 ] = ( xy + wz ) * sx;
	te[ 2 ] = ( xz - wy ) * sx;
	te[ 3 ] = 0;

	te[ 4 ] = ( xy - wz ) * sy;
	te[ 5 ] = ( 1 - ( xx + zz ) ) * sy;
	te[ 6 ] = ( yz + wx ) * sy;
	te[ 7 ] = 0;

	te[ 8 ] = ( xz + wy ) * sz;
	te[ 9 ] = ( yz - wx ) * sz;
	te[ 10 ] = ( 1 - ( xx + yy ) ) * sz;
	te[ 11 ] = 0;

	te[ 12 ] = px;
	te[ 13 ] = py;
	te[ 14 ] = pz;
	te[ 15 ] = 1;

}

// The transform is as recorded.
function sameTransform( position, quaternion, scale, o ) {

	return trs[ o ] === quaternion._x && trs[ o + 1 ] === quaternion._y && trs[ o + 2 ] === quaternion._z &&
		trs[ o + 3 ] === quaternion._w && trs[ o + 4 ] === position.x && trs[ o + 5 ] === position.y &&
		trs[ o + 6 ] === position.z && trs[ o + 7 ] === scale.x && trs[ o + 8 ] === scale.y && trs[ o + 9 ] === scale.z;

}

// The upper three rows of a matrix set by hand are as recorded; records them when they are not.
function sameMatrix( te, o ) {

	let same = true;
	for ( let k = 0, at = o; k < 16; k ++ ) {

		if ( ( k & 3 ) === 3 ) continue;
		if ( trs[ at ] !== te[ k ] ) {

			trs[ at ] = te[ k ];
			same = false;

		}

		at ++;

	}

	return same;

}

// Matrix4.multiplyMatrices( parent's world matrix, local matrix ); without a parent the local matrix.
function multiplyWorld( te, ae, be ) {

	if ( ae === null ) {

		for ( let k = 0; k < 16; k ++ ) te[ k ] = be[ k ];
		return;

	}

	const a11 = ae[ 0 ], a12 = ae[ 4 ], a13 = ae[ 8 ], a14 = ae[ 12 ];
	const a21 = ae[ 1 ], a22 = ae[ 5 ], a23 = ae[ 9 ], a24 = ae[ 13 ];
	const a31 = ae[ 2 ], a32 = ae[ 6 ], a33 = ae[ 10 ], a34 = ae[ 14 ];
	const a41 = ae[ 3 ], a42 = ae[ 7 ], a43 = ae[ 11 ], a44 = ae[ 15 ];

	const b11 = be[ 0 ], b12 = be[ 4 ], b13 = be[ 8 ], b14 = be[ 12 ];
	const b21 = be[ 1 ], b22 = be[ 5 ], b23 = be[ 9 ], b24 = be[ 13 ];
	const b31 = be[ 2 ], b32 = be[ 6 ], b33 = be[ 10 ], b34 = be[ 14 ];
	const b41 = be[ 3 ], b42 = be[ 7 ], b43 = be[ 11 ], b44 = be[ 15 ];

	te[ 0 ] = a11 * b11 + a12 * b21 + a13 * b31 + a14 * b41;
	te[ 4 ] = a11 * b12 + a12 * b22 + a13 * b32 + a14 * b42;
	te[ 8 ] = a11 * b13 + a12 * b23 + a13 * b33 + a14 * b43;
	te[ 12 ] = a11 * b14 + a12 * b24 + a13 * b34 + a14 * b44;

	te[ 1 ] = a21 * b11 + a22 * b21 + a23 * b31 + a24 * b41;
	te[ 5 ] = a21 * b12 + a22 * b22 + a23 * b32 + a24 * b42;
	te[ 9 ] = a21 * b13 + a22 * b23 + a23 * b33 + a24 * b43;
	te[ 13 ] = a21 * b14 + a22 * b24 + a23 * b34 + a24 * b44;

	te[ 2 ] = a31 * b11 + a32 * b21 + a33 * b31 + a34 * b41;
	te[ 6 ] = a31 * b12 + a32 * b22 + a33 * b32 + a34 * b42;
	te[ 10 ] = a31 * b13 + a32 * b23 + a33 * b33 + a34 * b43;
	te[ 14 ] = a31 * b14 + a32 * b24 + a33 * b34 + a34 * b44;

	te[ 3 ] = a41 * b11 + a42 * b21 + a43 * b31 + a44 * b41;
	te[ 7 ] = a41 * b12 + a42 * b22 + a43 * b32 + a44 * b42;
	te[ 11 ] = a41 * b13 + a42 * b23 + a43 * b33 + a44 * b43;
	te[ 15 ] = a41 * b14 + a42 * b24 + a43 * b34 + a44 * b44;

}

// A node that is not stored got a new world matrix: its version, and the matrix where the kernels read it.
function publish( at, parentVersion, elements ) {

	versions[ 2 * at + 1 ] = parentVersion;
	versions[ 2 * at ] = ++ counter[ 0 ];
	const o = at * 16;
	for ( let k = 0; k < 16; k ++ ) storedWorlds[ o + k ] = elements[ k ];

}

// A node and its ancestors, the root first, cached until the scene graph changes there.
const chains = new WeakMap();

function chainHolds( { nodes, kinds } ) {

	let above = null;
	for ( let i = 0; i < nodes.length; i ++ ) {

		const node = nodes[ i ];
		if ( node.parent !== above || kindOfNode( node ) !== kinds[ i ] ) return false;
		above = node;

	}

	return true;

}

function chainOf( node ) {

	const version = sceneGraphVersion();
	let chain = chains.get( node );
	if ( chain !== undefined && ( chain.version === version || chainHolds( chain ) ) ) {

		chain.version = version;
		return chain;

	}

	const nodes = [];
	for ( let current = node; current !== null; current = current.parent ) nodes.push( current );
	nodes.reverse();
	// The nearest ancestor with an updateWorldMatrix of its own is asked itself.
	let own = nodes.length - 2;
	while ( own >= 0 && nodes[ own ].updateWorldMatrix === updateWorldMatrix && nodes[ own ].updateMatrix === baseUpdateMatrix ) own --;
	chain = { version, own, nodes, plain: node.updateMatrix === baseUpdateMatrix, slots: Int32Array.from( nodes, slot ),
		kinds: Uint8Array.from( nodes, kindOfNode ) };
	chains.set( node, chain );
	return chain;

}

// Object3D.updateWorldMatrix.
function updateWorldMatrix( updateParents, updateChildren ) {

	const chain = chainOf( this );
	const { nodes, slots, kinds } = chain;
	const last = nodes.length - 1;
	let i = updateParents === true ? 0 : last;
	if ( updateParents === true && chain.own >= 0 ) {

		nodes[ chain.own ].updateWorldMatrix( true, false );
		i = chain.own + 1;

	}

	let above = i === 0 ? 0 : slots[ i - 1 ];
	for ( ; i <= last; i ++ ) {

		const at = slots[ i ], parentVersion = versions[ 2 * above ];
		if ( kinds[ i ] !== 0 ) {

			if ( versions[ 2 * at + 1 ] !== parentVersion ) kernel.node_refresh( at, above, kinds[ i ] );
			above = at;
			continue;

		}

		const node = nodes[ i ], o = at * TRS;
		const automatic = node.matrixAutoUpdate;
		const same = automatic ? sameTransform( node.position, node.quaternion, node.scale, o ) : sameMatrix( node.matrix.elements, o );
		if ( ! same || versions[ 2 * at + 1 ] !== parentVersion || node.matrixWorldNeedsUpdate !== false ) {

			if ( automatic ) {

				if ( i === last && ! chain.plain ) node.updateMatrix();
				else composeLocal( node.matrix.elements, node.position, node.quaternion, node.scale, o );

			}

			if ( node.matrixWorldAutoUpdate === true ) {

				multiplyWorld( node.matrixWorld.elements, i === 0 ? null : nodes[ i - 1 ].matrixWorld.elements, node.matrix.elements );
				// A matrix set by hand keeps its flag for updateMatrixWorld.
				if ( automatic ) node.matrixWorldNeedsUpdate = false;

			} else node.matrixWorldNeedsUpdate = true;

			publish( at, parentVersion, node.matrixWorld.elements );

		}

		above = at;

	}

	if ( updateChildren === true && this.children.length > 0 ) walk( this, false, true );

}

// Object3D.updateMatrixWorld.
function updateMatrixWorld( force ) {

	walk( this, force === true, false );

}

proto.updateWorldMatrix = updateWorldMatrix;
proto.updateMatrixWorld = updateMatrixWorld;

// How the matrix walk treats a node.
const MODE_OWN = 0, MODE_PLAIN = 1, MODE_SKINNED = 2;

function modeOf( node ) {

	if ( node.updateMatrix !== baseUpdateMatrix ) return MODE_OWN;
	if ( node.updateMatrixWorld === updateMatrixWorld ) return MODE_PLAIN;
	if ( node.updateMatrixWorld === skinnedUpdateMatrixWorld ) return MODE_SKINNED;
	return MODE_OWN;

}

function methodsUnchanged() {

	return proto.updateMatrixWorld === updateMatrixWorld && proto.updateWorldMatrix === updateWorldMatrix &&
		proto.updateMatrix === baseUpdateMatrix && SkinnedMesh.prototype.updateMatrixWorld === skinnedUpdateMatrixWorld;

}

// Node kinds for projectObject: the branches of its visible case.
export const KIND_NONE = 0, KIND_GROUP = 1, KIND_LOD = 2, KIND_LIGHT = 3, KIND_DRAWN = 4;

function kindOf( node ) {

	if ( node.isGroup ) return KIND_GROUP;
	if ( node.isLOD ) return KIND_LOD;
	if ( node.isLight ) return KIND_LIGHT;
	if ( node.isSprite || node.isMesh || node.isLine || node.isPoints ) return KIND_DRAWN;
	return KIND_NONE;

}

// The bind matrix inverse of a skinned mesh, kept in the kernels' memory.
const binds = new WeakMap();
const bindsGone = new FinalizationRegistry( at => release( at, 128 ) );

function bindOf( mesh ) {

	const matrix = mesh.bindMatrixInverse;
	let at = binds.get( matrix );
	if ( at === undefined ) {

		at = allocate( 128 );
		const elements = new Float64Array( memory.buffer, at, 16 );
		elements.set( matrix.elements );
		matrix.elements = elements;
		binds.set( matrix, at );
		bindsGone.register( matrix, at );

	}

	return at;

}

// The kernel's arrays of an order: per node bound 8 bytes, slots, parents' slots and binds 4 each, kinds and computed 1.
const ORDER_BYTES = 8 + 3 * 4 + 2;
const ordersGone = new FinalizationRegistry( held => release( held.at, held.bytes ) );

class SceneOrder {

	constructor() {

		this.version = - 1;
		this.others = - 1;
		this.arrangement = null;
		this.indices = new Map();
		this.nodes = [];
		this.parents = new Int32Array( 0 );
		this.ends = new Int32Array( 0 );
		this.kinds = new Uint8Array( 0 );
		this.modes = new Uint8Array( 0 );
		this.project = new Int32Array( 0 );
		this.groups = new Int32Array( 0 );
		this.visible = new Int32Array( 0 );
		this.hasLod = false;
		this.walk = { at: 0, bytes: 0 };
		ordersGone.register( this, this.walk );
		this.groupOrders = new Float64Array( 0 );
		// The kernel's arrays.
		this.held = { at: 0, bytes: 0 };
		ordersGone.register( this, this.held );

	}

	// Whether the graph is again as it was built from.
	holds() {

		return this.others === otherChanges() && ( this.arrangement === swaps.arrangement || this.nodes.includes( swaps.place ) === false );

	}

	// Gives the kernel's memory back.
	drop() {

		for ( const held of [ this.held, this.walk ] ) {

			if ( held.bytes > 0 ) release( held.at, held.bytes );
			held.at = held.bytes = 0;

		}

		this.nodes = [];

	}

	// Room for n nodes in the kernel's memory.
	reserve( n ) {

		const held = this.held;
		if ( held.bytes < n * ORDER_BYTES ) {

			if ( held.bytes > 0 ) release( held.at, held.bytes );
			held.bytes = Math.ceil( n * 1.25 ) * ORDER_BYTES;
			held.at = allocate( held.bytes );

		}

		const { buffer } = memory;
		let at = held.at;
		// The version of the world matrix each skinned mesh's bind matrix inverse was taken from.
		this.bound = new Float64Array( buffer, at, n ).fill( - 1 );
		this.slots = new Int32Array( buffer, at += 8 * n, n );
		this.above = new Int32Array( buffer, at += 4 * n, n );
		this.bindAt = new Int32Array( buffer, at += 4 * n, n ).fill( 0 );
		// How the kernel treats each node (nodes.c), and which nodes the last walk computed.
		this.stored = new Uint8Array( buffer, at += 4 * n, n );
		this.computed = new Uint8Array( buffer, at + n, n );

	}

	build( root ) {

		const nodes = this.nodes;
		nodes.length = 0;
		const parents = [];
		const stack = [ root ];
		const parentStack = [ - 1 ];
		while ( stack.length > 0 ) {

			const node = stack.pop();
			const index = nodes.length;
			nodes.push( node );
			parents.push( parentStack.pop() );
			const children = node.children;
			for ( let i = children.length - 1; i >= 0; i -- ) {

				stack.push( children[ i ] );
				parentStack.push( index );

			}

		}

		const n = nodes.length;
		this.parents = Int32Array.from( parents );
		this.ends = new Int32Array( n );
		for ( let i = n - 1; i >= 0; i -- ) {

			if ( this.ends[ i ] === 0 ) this.ends[ i ] = i + 1;
			const parent = this.parents[ i ];
			if ( parent >= 0 && this.ends[ parent ] < this.ends[ i ] ) this.ends[ parent ] = this.ends[ i ];

		}

		this.kinds = new Uint8Array( n );
		this.modes = new Uint8Array( n );
		this.groupOrders = new Float64Array( n );
		this.reserve( n );
		for ( let i = 0; i < n; i ++ ) {

			const node = nodes[ i ];
			this.kinds[ i ] = kindOf( node );
			const mode = this.modes[ i ] = modeOf( node );
			this.slots[ i ] = slot( node );
			this.above[ i ] = i > 0 ? this.slots[ this.parents[ i ] ] : 0;
			let stored = i === 0 || mode === MODE_OWN || node.updateWorldMatrix !== updateWorldMatrix ? 0 : kindOfNode( node );
			if ( mode === MODE_SKINNED && stored !== 0 ) {

				if ( node.bindMode === AttachedBindMode ) {

					this.bindAt[ i ] = bindOf( node );
					stored |= 4;

				} else stored = 0;

			}

			this.stored[ i ] = stored;

		}

		// The nodes projectObject has something to do for: what is drawn, lights and LODs, and their ancestors.
		const needed = new Uint8Array( n );
		for ( let i = n - 1; i >= 0; i -- ) {

			if ( this.kinds[ i ] > KIND_GROUP ) needed[ i ] = 1;
			if ( needed[ i ] === 1 && this.parents[ i ] >= 0 ) needed[ this.parents[ i ] ] = 1;

		}

		const project = [];
		for ( let i = 0; i < n; i ++ ) if ( needed[ i ] === 1 ) project.push( i );
		this.project = Int32Array.from( project );
		// The nearest group above each node: groups alone change the render order of what is below them.
		this.groups = new Int32Array( n ).fill( - 1 );

		for ( let i = 1; i < n; i ++ ) {

			const parent = this.parents[ i ];
			this.groups[ i ] = this.kinds[ parent ] === KIND_GROUP ? parent : this.groups[ parent ];

		}

		const m = project.length, { buffer } = memory;
		if ( this.walk.bytes > 0 ) release( this.walk.at, this.walk.bytes );
		this.walk.bytes = 13 * m;
		const at = this.walk.at = allocate( this.walk.bytes );
		new Int32Array( buffer, at, m ).set( project.map( i => this.slots[ i ] ) );
		new Int32Array( buffer, at + 4 * m, m ).set( project.map( i => this.projectAt( this.ends[ i ] ) ) );
		this.visible = new Int32Array( buffer, at + 8 * m, m );
		new Uint8Array( buffer, at + 12 * m, m ).set( project.map( i => this.kinds[ i ] === KIND_NONE ? 0 : 1 ) );
		this.hasLod = this.kinds.includes( KIND_LOD );

		this.indices = new Map();
		this.version = sceneGraphVersion();
		this.others = otherChanges();
		this.arrangement = swaps.arrangement;

	}

	// The entries start..end of project that are visible, no plain nodes, and not out of the picture of the render call that
	// setClip began, as positions in project in this.visible; returns their number.
	projectVisible( start, end ) {

		const at = this.walk.at, m = this.project.length;
		return kernel.draw_project( at, at + 4 * m, at + 12 * m, start, end, at + 8 * m, limits.byteOffset, clip.at, clip.id );

	}

	// The first entry of project at or after a position in the order.
	projectAt( index ) {

		const project = this.project;
		let low = 0, high = project.length;
		while ( low < high ) {

			const middle = ( low + high ) >> 1;
			if ( project[ middle ] < index ) low = middle + 1;
			else high = middle;

		}

		return low;

	}

	// The node's position in the order (-1 when it is not in the scene).
	indexOf( node ) {

		// Few nodes are asked for, again and again.
		let index = this.indices.get( node );
		if ( index === undefined ) this.indices.set( node, index = this.nodes.indexOf( node ) );
		return index;

	}

}

// Per root the orders of its arrangements (sceneGraphVersion.js swapChildren), the present one first.
const orders = new WeakMap();

export function sceneOrder( root ) {

	let list = orders.get( root );
	if ( list === undefined ) orders.set( root, list = [ new SceneOrder() ] );
	const version = sceneGraphVersion(), same = methodsUnchanged();
	let order = list[ 0 ];
	if ( order.version === version && same ) return order;

	const kept = same ? list.findIndex( order => order.holds() ) : - 1;
	if ( kept >= 0 ) {

		order = list[ kept ];
		order.version = version;
		order.groupOrders.fill( 0 );

	} else {

		// Orders of a graph that is gone cannot hold again.
		const others = otherChanges(), gone = list.filter( order => ! same || order.others !== others );
		if ( gone.length > 0 ) {

			order = gone[ 0 ];
			for ( const other of gone.slice( 1 ) ) other.drop();
			list = list.filter( order => ! gone.includes( order ) );

		} else order = new SceneOrder();
		order.build( root );

	}

	orders.set( root, [ order, ...list.filter( other => other !== order ) ] );
	return order;

}

// Object3D.updateMatrixWorld( force ) on root.
export function updateSceneMatrixWorld( root, force ) {

	if ( root.updateMatrixWorld !== updateMatrixWorld ) root.updateMatrixWorld( force );
	else walk( root, force === true, false );

}

// Object3D's updateMatrixWorld( force ) on root, as a loop; with below, updateWorldMatrix( false, true ) on root's
// descendants (root itself is done). root's own methods are not called: they are what calls this.
function walk( root, force, below ) {

	const order = sceneOrder( root );
	const { nodes, parents, ends, modes, slots, above, bindAt, stored, computed, bound } = order;
	if ( root.parent !== null ) above[ 0 ] = slot( root.parent );
	else above[ 0 ] = 0;

	for ( let i = below ? 1 : 0, n = nodes.length; i < n; ) {

		if ( stored[ i ] !== 0 ) {

			i = kernel.node_walk( slots.byteOffset, above.byteOffset, stored.byteOffset, computed.byteOffset, bindAt.byteOffset, bound.byteOffset,
				i, n, force ? 1 : 0, below ? 1 : 0 );
			continue;

		}

		const parent = parents[ i ], node = nodes[ i ];
		if ( i > 0 && ( below ? node.updateWorldMatrix !== updateWorldMatrix || node.updateMatrix !== baseUpdateMatrix : modes[ i ] === MODE_OWN ) ) {

			// The node's own method recurses through its subtree.
			if ( below ) node.updateWorldMatrix( false, true );
			else node.updateMatrixWorld( force || computed[ parent ] === 1 );
			i = ends[ i ];
			continue;

		}

		const at = slots[ i ], o = at * TRS, parentVersion = versions[ 2 * above[ i ] ];
		const automatic = node.matrixAutoUpdate;
		const same = automatic ? sameTransform( node.position, node.quaternion, node.scale, o ) : sameMatrix( node.matrix.elements, o );
		if ( same && force === false && versions[ 2 * at + 1 ] === parentVersion && node.matrixWorldNeedsUpdate === false ) computed[ i ] = 0;
		else {

			if ( automatic ) {

				if ( node.updateMatrix === baseUpdateMatrix ) composeLocal( node.matrix.elements, node.position, node.quaternion, node.scale, o );
				else node.updateMatrix();

			}

			if ( node.matrixWorldAutoUpdate === true ) multiplyWorld( node.matrixWorld.elements, node.parent === null ? null : node.parent.matrixWorld.elements, node.matrix.elements );
			if ( ! below || ( automatic && node.matrixWorldAutoUpdate === true ) ) node.matrixWorldNeedsUpdate = false;
			else if ( automatic ) node.matrixWorldNeedsUpdate = true;
			computed[ i ] = 1;
			publish( at, parentVersion, node.matrixWorld.elements );

		}

		if ( modes[ i ] === MODE_SKINNED && i > 0 && ! below ) {

			// SkinnedMesh.updateMatrixWorld after Object3D's. Its descendants never read the bind matrices.
			if ( node.bindMode === AttachedBindMode ) {

				if ( bound[ i ] !== versions[ 2 * at ] ) {

					node.bindMatrixInverse.copy( node.matrixWorld ).invert();
					bound[ i ] = versions[ 2 * at ];

				}

			} else if ( node.bindMode === DetachedBindMode ) {

				node.bindMatrixInverse.copy( node.bindMatrix ).invert();

			} else {

				console.warn( 'THREE.SkinnedMesh: Unrecognized bindMode: ' + node.bindMode );

			}

		}

		i ++;

	}

}

// Skeleton.update, but the bone texture is marked for upload only when a bone matrix changed bits. Every render() runs
// it, and an MV frame renders the scene several times with the same pose.
const skins = new WeakMap();
const skinsGone = new FinalizationRegistry( held => release( held.at, held.bytes ) );
const placesGone = new FinalizationRegistry( held => {

	release( held.at, held.bytes );
	boneAtlas.free( held.place );

} );

function skinOf( skeleton ) {

	let skin = skins.get( skeleton );
	const { bones, boneInverses, boneTexture } = skeleton, n = bones.length;
	if ( skin !== undefined && skin.matrices === skeleton.boneMatrices && skin.texture === boneTexture && skin.count === n ) return skin;

	const bytes = 8 + n * 132, at = allocate( bytes ), { buffer } = memory;
	const inverses = new Float64Array( buffer, at + 8, n * 16 );
	const slots = new Int32Array( buffer, at + 8 + n * 128, n );
	bones.forEach( ( bone, i ) => {

		inverses.set( boneInverses[ i ].elements, i * 16 );
		slots[ i ] = bone ? slot( bone ) : 0;

	} );
	// Bones that are not stored: their matrices may have been set without a refresh.
	const loose = bones.filter( bone => bone && kindOfNode( bone ) === 0 );
	const next = { matrices: null, texture: boneTexture, count: n, loose, seen: - 1, place: null, args: [ slots.byteOffset, inverses.byteOffset, 0, n, at ] };
	const held = new WeakRef( skeleton );
	// The skeleton's own arrays are the ones in the atlas; a texture of its own (for three.js materials) shows them too.
	const show = place => {

		const skeleton = held.deref();
		if ( skeleton === undefined ) return;
		next.matrices = skeleton.boneMatrices = place.matrices;
		next.args[ 2 ] = place.matrices.byteOffset;
		if ( boneTexture !== null ) boneTexture.image.data = place.matrices;

	};
	const { boneMatrices } = skeleton;
	next.place = boneAtlas.take( Math.ceil( boneMatrices.length / 16 ), show );
	next.place.matrices.set( boneMatrices );
	boneAtlas.touch( next.place );
	show( next.place );
	new Float64Array( buffer, at, 1 )[ 0 ] = - 1;
	skins.set( skeleton, next );
	placesGone.register( skeleton, { at, bytes, place: next.place } );
	return next;

}

// The skeleton's first matrix in the atlas.
export function firstBone( skeleton ) {

	return skinOf( skeleton ).place.first;

}

// A node that is not stored: its world matrix may have been set without a refresh.
export function syncWorld( node ) {

	const at = slot( node ), elements = node.matrixWorld.elements;
	for ( let k = 0; k < 16; k ++ ) if ( storedWorlds[ at * 16 + k ] !== elements[ k ] ) {

		publish( at, versions[ 2 * at + 1 ], elements );
		return;

	}

}

// A node whose world matrix was just written by hand.
export function worldChanged( node ) {

	syncWorld( node );
	versions[ 2 * slot( node ) ] = ++ counter[ 0 ];

}

export function updateSkeleton( skeleton ) {

	const skin = skinOf( skeleton );
	// Nothing in the scene has moved.
	if ( skin.seen === counter[ 0 ] && skin.loose.length === 0 ) return;
	skin.seen = counter[ 0 ];
	for ( const bone of skin.loose ) syncWorld( bone );

	const [ slots, inverses, out, n, seen ] = skin.args;
	if ( kernel.node_skin( slots, inverses, out, n, seen ) === 0 ) return;
	boneAtlas.touch( skin.place );
	if ( skeleton.boneTexture !== null ) skeleton.boneTexture.needsUpdate = true;

}

// The nodes whose transforms and matrices a dynamics Worker computes (a performer graph), and the shared numbers they
// travel through: per node the transform (TRS numbers), then per node the local and world matrix, then per node a byte:
// visible or not (counted as a number each).
export const SHARED_NUMBERS = TRS + 33;

export class SharedNodes {

	constructor( nodes ) {

		this.nodes = nodes;
		this.count = nodes.length;
		const slots = nodes.map( slot );
		if ( nodes.some( node => kindOfNode( node ) !== 1 ) ) throw new Error( 'A shared node is not stored.' );
		// Runs of consecutive slots are copied in one piece.
		this.runs = [];
		for ( let i = 0; i < slots.length; ) {

			let end = i + 1;
			while ( end < slots.length && slots[ end ] === slots[ i ] + end - i ) end ++;
			this.runs.push( [ i, slots[ i ], end - i ] );
			i = end;

		}

		this.version = - 1;
		this.parentVersion = - 1;
		const bytes = nodes.length * 8;
		this.slots = new Int32Array( memory.buffer, allocate( bytes ), nodes.length );
		this.slots.set( slots );
		this.above = new Int32Array( memory.buffer, this.slots.byteOffset + nodes.length * 4, nodes.length );
		skinsGone.register( this, { at: this.slots.byteOffset, bytes } );
		this.flags = null;

	}

	flagsIn( floats ) {

		if ( this.flags === null || this.flags.buffer !== floats.buffer ) {

			this.flags = new Uint8Array( floats.buffer, floats.byteOffset + this.count * ( SHARED_NUMBERS - 1 ) * 8, this.count );

		}

		return this.flags;

	}

	// Brings the matrices above the nodes up to date and remembers their version for read.
	begin() {

		const parent = this.nodes[ 0 ].parent;
		if ( parent !== null ) parent.updateWorldMatrix( true, false );
		this.parentVersion = parent === null ? 0 : versions[ 2 * slot( parent ) ];

	}

	write( floats, matrices ) {

		const n = this.count, flags = this.flagsIn( floats );
		for ( const [ i, at, length ] of this.runs ) {

			flags.set( shown.subarray( at, at + length ), i );
			floats.set( trs.subarray( at * TRS, ( at + length ) * TRS ), i * TRS );
			if ( ! matrices ) continue;
			floats.set( storedLocals.subarray( at * 16, ( at + length ) * 16 ), n * TRS + i * 16 );
			floats.set( storedWorlds.subarray( at * 16, ( at + length ) * 16 ), n * ( TRS + 16 ) + i * 16 );

		}

	}

	read( floats, matrices ) {

		const n = this.count;
		for ( const [ i, at, length ] of this.runs ) {

			trs.set( floats.subarray( i * TRS, ( i + length ) * TRS ), at * TRS );
			if ( matrices ) {

				storedLocals.set( floats.subarray( n * TRS + i * 16, n * TRS + ( i + length ) * 16 ), at * 16 );
				storedWorlds.set( floats.subarray( n * ( TRS + 16 ) + i * 16, n * ( TRS + 16 ) + ( i + length ) * 16 ), at * 16 );

			}

		}

		const { slots } = this, flags = this.flagsIn( floats );
		for ( let i = 0; i < n; i ++ ) if ( shown[ slots[ i ] ] !== flags[ i ] ) this.nodes[ i ].visible = flags[ i ] !== 0;

		if ( ! matrices ) {

			for ( let i = 0; i < n; i ++ ) versions[ 2 * this.slots[ i ] + 1 ] = - 1;
			return;

		}

		// The matrices belong to these transforms and to the ancestors' matrices at begin(): walks keep them until one of
		// those changes.
		if ( this.version !== sceneGraphVersion() ) {

			this.version = sceneGraphVersion();
			this.nodes.forEach( ( node, i ) => { this.above[ i ] = node.parent === null ? 0 : slot( node.parent ); } );

		}

		kernel.node_adopt( this.slots.byteOffset, this.above.byteOffset, n, this.parentVersion );

	}

}
