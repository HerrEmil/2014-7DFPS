/**
 * @author mrdoob / http://mrdoob.com/
 */

THREE.PointerLockControls = function ( camera ) {

	var scope = this;

	camera.rotation.set( 0, 0, 0 );

	var pitchObject = new THREE.Object3D();
	pitchObject.add( camera );

	var yawObject = new THREE.Object3D();
	yawObject.position.y = 10;
	yawObject.add( pitchObject );

	var moveForward = false;
	var moveBackward = false;
	var moveLeft = false;
	var moveRight = false;

	var isOnObject = false;
	var canJump = false;

	var prevTime = performance.now();

	// Explicit-Euler damping in update(): velocity *= ( 1 - DAMPING * delta ).
	// That is only a decay while delta < 1 / DAMPING; past that limit the factor
	// changes sign and AMPLIFIES velocity instead of shrinking it, and the
	// translate on the same frame scales displacement with delta^2. MAX_DELTA is
	// exactly that limit, so the two must stay tied — never edit one alone.
	var DAMPING = 10.0;          // per second
	var MAX_DELTA = 1 / DAMPING; // seconds

	var velocity = new THREE.Vector3();

	var PI_2 = Math.PI / 2;

	var onMouseMove = function ( event ) {

		var movementX = event.movementX || event.mozMovementX || event.webkitMovementX || 0;
		var movementY = event.movementY || event.mozMovementY || event.webkitMovementY || 0;

		yawObject.rotation.y -= movementX * 0.002;
		pitchObject.rotation.x -= movementY * 0.002;

		pitchObject.rotation.x = Math.max( - PI_2, Math.min( PI_2, pitchObject.rotation.x ) );

	};

	var onKeyDown = function ( event ) {

		switch ( event.keyCode ) {

			case 38: // up
			case 87: // w
				moveForward = true;
				break;

			case 37: // left
			case 65: // a
				moveLeft = true; break;

			case 40: // down
			case 83: // s
				moveBackward = true;
				break;

			case 39: // right
			case 68: // d
				moveRight = true;
				break;

			case 32: // space
				if ( canJump === true ) velocity.y += 350;
				canJump = false;
				break;

		}

	};

	var onKeyUp = function ( event ) {

		switch( event.keyCode ) {

			case 38: // up
			case 87: // w
				moveForward = false;
				break;

			case 37: // left
			case 65: // a
				moveLeft = false;
				break;

			case 40: // down
			case 83: // s
				moveBackward = false;
				break;

			case 39: // right
			case 68: // d
				moveRight = false;
				break;

		}

	};

	// Diverges from upstream mrdoob: input is suppressed while paused, and the
	// gate lives HERE, at the registration site, so a handler cannot be added
	// ungated by accident — which is how three separate defects shipped, one per
	// handler. Paused keydowns are not merely cosmetic: animate()
	// (js/7DFPS-2014.js) re-arms `canJump` from the ground raycast every frame
	// regardless of `enabled`, so an ungated Space banks unbounded velocity.y
	// against the pause overlay.
	var whileEnabled = function ( handler ) {

		return function ( event ) { if ( scope.enabled !== false ) handler( event ); };

	};

	document.addEventListener( 'mousemove', whileEnabled( onMouseMove ), false );
	document.addEventListener( 'keydown', whileEnabled( onKeyDown ), false );

	// While playing, right-click is a game control (rotate, bound in
	// js/7DFPS-2014.js), but it also opens the browser's default context menu,
	// which steals focus and drops pointer lock — bouncing the player out of the
	// game on every rotate. Gated like the rest, so the normal menu still works
	// on the "Click to play" overlay and anywhere the game is not being played.
	document.addEventListener( 'contextmenu', whileEnabled( function ( event ) { event.preventDefault(); } ), false );

	// DELIBERATELY UNGATED: a key pressed while playing and released while paused
	// must still clear its flag, or movement latches forever.
	document.addEventListener( 'keyup', onKeyUp, false );
	// A release in another window won't reach onKeyUp. Keep the player's momentum.
	window.addEventListener( 'blur', function () {
		moveForward = moveBackward = moveLeft = moveRight = false;
	}, false );

	this.enabled = false;

	// Exposed so play-only handlers defined outside this file register through
	// the same gate. Rationale at the definition above.
	this.whileEnabled = whileEnabled;

	this.getObject = function () {

		return yawObject;

	};

	this.isOnObject = function ( boolean ) {

		isOnObject = boolean;
		canJump = boolean;

	};

	this.getDirection = function() {

		// assumes the camera itself is not rotated

		var direction = new THREE.Vector3( 0, 0, -1 );
		var rotation = new THREE.Euler( 0, 0, 0, "YXZ" );

		return function( v ) {

			rotation.set( pitchObject.rotation.x, yawObject.rotation.y, 0 );

			v.copy( direction ).applyEuler( rotation );

			return v;

		}

	}();

	this.update = function () {

		var time = performance.now();

		// Diverges from upstream mrdoob: prevTime keeps advancing while disabled,
		// so resuming does not hand the next frame the whole pause as its delta.
		// Velocity deliberately survives a pause — momentum carrying across it
		// reads as correct — so do not reset it here.
		if ( scope.enabled === false ) { prevTime = time; return; }

		// Any real stall — GC, a backgrounded tab, a slow machine — otherwise
		// pushes delta past MAX_DELTA and inverts the damping. At exactly
		// MAX_DELTA the factor is 0, so a stalled frame costs the player their
		// momentum rather than reversing it: the right outcome for a frame that
		// never happened.
		var delta = Math.min( ( time - prevTime ) / 1000, MAX_DELTA );

		velocity.x -= velocity.x * DAMPING * delta;
		velocity.z -= velocity.z * DAMPING * delta;

		velocity.y -= 9.8 * 100.0 * delta; // 100.0 = mass

		if ( moveForward ) velocity.z -= 400.0 * delta;
		if ( moveBackward ) velocity.z += 400.0 * delta;

		if ( moveLeft ) velocity.x -= 400.0 * delta;
		if ( moveRight ) velocity.x += 400.0 * delta;

		if ( isOnObject === true ) {

			velocity.y = Math.max( 0, velocity.y );

		}

		yawObject.translateX( velocity.x * delta );
		yawObject.translateY( velocity.y * delta ); 
		yawObject.translateZ( velocity.z * delta );

		if ( yawObject.position.y < 10 ) {

			velocity.y = 0;
			yawObject.position.y = 10;

			canJump = true;

		}

		prevTime = time;

	};

};
