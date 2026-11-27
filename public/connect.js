const status = document.querySelector('#status')
const ticket = location.hash.slice(1)
history.replaceState(null, '', location.pathname)

try {
  const response = await fetch('/api/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticket })
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.message)
  sessionStorage.setItem('local-mindmap-session', result.session)
  location.replace(result.path)
} catch (error) {
  status.textContent = error.message
}
