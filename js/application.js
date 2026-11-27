// Wait till the browser is ready to render the game (avoids glitches)
window.requestAnimationFrame(function () {
  var game = new GameManager(4, KeyboardInputManager, HTMLActuator, LocalStorageManager);

  var chart = new QChart(document.querySelector(".q-chart-wrap"),
                         document.querySelector(".q-data tbody"));

  new QRunner(game, document.querySelector(".q-panel"), chart);
});
