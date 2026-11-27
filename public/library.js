const list = document.querySelector('#files')
const status = document.querySelector('#status')
const headers = { 'X-Mindmap-Session': sessionStorage.getItem('local-mindmap-session') ?? '' }
const response = await fetch(`/api/files${location.search}`, { headers })
const result = await response.json()

function directoryLink(path, label) {
  const link = document.createElement('a')
  link.href = `/?${new URLSearchParams({ dir: path })}`
  link.textContent = label
  return link
}

if (!response.ok) {
  status.textContent = result.message
  if (response.status !== 403) list.append(directoryLink('', '返回文件目录'))
} else {
  document.querySelector('#directory').textContent = result.directory
  if (result.parent !== null) {
    const row = document.createElement('li')
    row.append(directoryLink(result.parent, '上一级'))
    list.append(row)
  }
  for (const entry of result.entries) {
    const row = document.createElement('li')
    if (entry.directory) {
      row.append(directoryLink(entry.path, `${entry.name}/`))
    } else {
      const button = document.createElement('button')
      button.textContent = entry.name
      button.addEventListener('click', async () => {
        button.disabled = true
        try {
          const response = await fetch('/api/open', {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: entry.path })
          })
          const result = await response.json()
          if (!response.ok) throw new Error(result.message)
          location.assign(result.url)
        } catch (error) {
          status.textContent = error.message
          button.disabled = false
        }
      })
      row.append(button)
    }
    list.append(row)
  }
  if (!result.entries.length) status.textContent = '此目录中没有 .smm 文件。'
}
