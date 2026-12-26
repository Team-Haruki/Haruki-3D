// The engine's module (build-wasm.sh), its imports, and the changes that let several threads use one memory.

export function instantiate( module, memory ) {

	const { sin, cos, asin, acos, atan2, tan, pow, exp, cbrt } = Math;
	return new WebAssembly.Instance( module, { env: { memory }, math: { sin, cos, asin, acos, atan2, tan, pow, exp, cbrt } } ).exports;

}

function number( bytes, at ) {

	let value = 0, shift = 0, byte;
	do {

		byte = bytes[ at ++ ];
		value |= ( byte & 127 ) << shift;
		shift += 7;

	} while ( byte > 127 );
	return { value, at };

}

// [ id, start of the header, start of the content, end ]
function sections( bytes ) {

	const found = [];
	for ( let start = 8; start < bytes.length; ) {

		const { value, at } = number( bytes, start + 1 );
		found.push( [ bytes[ start ], start, at, at + value ] );
		start = at + value;

	}

	return found;

}

const IMPORT = 2, START = 8, DATA = 11, DATA_COUNT = 12;

// Imports its memory (with a maximum: flag 1) as a shared one (flag 3).
export function withSharedMemory( bytes ) {

	const out = bytes.slice(), [ , , start ] = sections( bytes ).find( ( [ id ] ) => id === IMPORT );
	let { value: count, at } = number( bytes, start );
	for ( ; count > 0; count -- ) {

		for ( let name = 0; name < 2; name ++ ) {

			const length = number( bytes, at );
			at = length.at + length.value;

		}

		const kind = bytes[ at ++ ];
		if ( kind === 2 && bytes[ at ] === 1 ) {

			out[ at ] = 3;
			return out;

		}

		if ( kind !== 0 ) break;
		at = number( bytes, at ).at;

	}

	throw new Error( 'The memory of the engine cannot be shared.' );

}

// Without what fills the memory when an instance starts: the data, and the start function that clears the rest.
export function withoutData( bytes ) {

	const kept = [ bytes.subarray( 0, 8 ), ...sections( bytes ).filter( ( [ id ] ) => id !== START && id !== DATA && id !== DATA_COUNT ).map( ( [ , start, , end ] ) => bytes.subarray( start, end ) ) ];
	const out = new Uint8Array( kept.reduce( ( sum, part ) => sum + part.length, 0 ) );
	let at = 0;
	for ( const part of kept ) {

		out.set( part, at );
		at += part.length;

	}

	return out;

}
