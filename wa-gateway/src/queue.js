const { log } = require('./logger');

class AIQueue {
  constructor(concurrency = 2) {
    this.concurrency = concurrency;
    this.running = 0;
    this.queue = [];
  }

  add(priority, taskData, executeFn, waitNotifyFn) {
    return new Promise((resolve, reject) => {
      const task = {
        priority,
        taskData,
        executeFn,
        resolve,
        reject,
        queuedAt: Date.now()
      };
      
      this.queue.push(task);
      // Sort: higher priority number comes first. If equal, older task comes first.
      this.queue.sort((a, b) => {
        if (b.priority !== a.priority) {
          return b.priority - a.priority;
        }
        return a.queuedAt - b.queuedAt;
      });
      
      const position = this.queue.indexOf(task) + 1; // 1-indexed position in queue
      // If the queue is long enough, trigger the waiting notification
      if (position >= 3 && this.running >= this.concurrency) {
        if (waitNotifyFn) {
          waitNotifyFn(position).catch(err => log('ERROR', 'Failed to send wait notification: ' + err.message));
        }
      }

      this._next();
    });
  }

  _next() {
    if (this.running >= this.concurrency || this.queue.length === 0) {
      return;
    }

    const task = this.queue.shift();
    this.running++;

    task.executeFn()
      .then(res => {
        task.resolve(res);
      })
      .catch(err => {
        task.reject(err);
      })
      .finally(() => {
        this.running--;
        this._next();
      });
  }
}

// Global instance with Max Concurrency 2
const aiQueue = new AIQueue(2);

module.exports = { aiQueue, AIQueue };
