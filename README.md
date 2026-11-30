### 2048 Softbots
==================================================================================================================

- The purpose of this project is to make multiple different softbots for the game 2048, using the open source code. The list of softbots are: 
    Random, UCS, Hill Climbing, Simulated Annealing, MiniMax, and Expectimax.
    
- The end goal is to have a simulated environment of 2048 where each softbot is demonstratable and comparable. Additionally, the user can play the game themselves. 

------------------------------------------------------------------------------------------------------------------

- Open Souce code: [gabrielecirulli's code](https://github.com/gabrielecirulli/2048.git)

- To run the process, simply run the index.html file and choose your desired browser.

==================================================================================================================

### Q-learning

- Press **Start Q-learning** and the bot learns by playing real games on the board (js/q_learning.js). One iteration = one whole game. It works from `index.html` directly; no Python server needed.
- Every finished game is added to `history` (iteration, score, best tile, moves). That array draws the **Max score per iteration** graph, and copies of the bot saved along the way power the play buttons, which unlock as training reaches them. A copy is saved at iterations 1, 25, 50 and 100, and at every tenth of **Train until** (training until 5000 adds 500, 1000, ..., 5000), without duplicates (`QLearning.milestonesFor`). **Latest** plays with everything learned so far; it only shows up when the latest iteration doesn't have its own button.
- Speed sliders: 1x-16x to watch, **Max** to learn as fast as the real game can run. Pause/continue keeps the learning; **Reset learning** clears it.
