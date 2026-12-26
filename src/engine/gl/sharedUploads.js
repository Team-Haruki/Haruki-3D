// Haruki: Safari refuses views of shared memory in WebGL. There the calls that take the kernels' memory copy it first.

const COUNTED = [ 'bufferData', 'bufferSubData', 'uniform1fv', 'uniform2fv', 'uniform3fv', 'uniform4fv', 'uniformMatrix4fv' ];

function accepts( gl ) {

	const buffer = gl.createBuffer();
	gl.bindBuffer( gl.ARRAY_BUFFER, buffer );
	try {

		gl.bufferData( gl.ARRAY_BUFFER, new Uint8Array( new SharedArrayBuffer( 4 ) ), gl.STREAM_DRAW );
		return true;

	} catch {

		return false;

	} finally {

		gl.bindBuffer( gl.ARRAY_BUFFER, null );
		gl.deleteBuffer( buffer );

	}

}

let room = new ArrayBuffer( 1 << 20 );

function unshared( view, from, to ) {

	const part = view.subarray( from, to );
	if ( room.byteLength < part.byteLength ) room = new ArrayBuffer( part.byteLength * 2 );
	const copy = new view.constructor( room, 0, part.length );
	copy.set( part );
	return copy;

}

export function acceptSharedMemory( gl ) {

	if ( accepts( gl ) ) return;
	for ( const name of [ ...COUNTED, 'texImage2D', 'texSubImage2D', 'texSubImage3D' ] ) {

		const call = gl[ name ], counted = COUNTED.includes( name );
		gl[ name ] = function ( ...values ) {

			const k = values.findIndex( value => ArrayBuffer.isView( value ) && value.buffer instanceof SharedArrayBuffer );
			if ( k >= 0 ) {

				// After the view: where to start in it and, but for textures, how many elements (0: the rest). bufferData has
				// its usage in between.
				const next = name === 'bufferData' ? k + 2 : k + 1, from = values[ next ] ?? 0, count = counted ? values[ next + 1 ] ?? 0 : 0;
				values[ k ] = unshared( values[ k ], from, count > 0 ? from + count : undefined );
				values.length = Math.min( values.length, next );

			}

			return call.apply( gl, values );

		};

	}

}
